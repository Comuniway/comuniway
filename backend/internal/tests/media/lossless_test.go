// SPDX-License-Identifier: MIT

package media_test

import (
	"bytes"
	"encoding/binary"
	"hash/crc32"
	"image"
	"image/color"
	"image/gif"
	"image/jpeg"
	"image/png"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/comuniway/comuniway/backend/internal/lib/lossless"
)

func TestJPEGKeepsMetadataAndSamples(t *testing.T) {
	var b bytes.Buffer
	require.NoError(t, jpeg.Encode(&b, image.NewGray(image.Rect(0, 0, 128, 128)), nil))
	// Include color, orientation and comment markers before the JPEG tables.
	var meta []byte
	for _, m := range []struct {
		id    byte
		value string
	}{{0xe1, "Exif\x00\x00orientation"}, {0xe2, "ICC_PROFILE\x00\x01\x01profile"}, {0xfe, "comment"}} {
		meta = append(meta, 0xff, m.id, 0, byte(2+len(m.value)))
		meta = append(meta, m.value...)
	}
	src := bytes.Join([][]byte{b.Bytes()[:2], meta, b.Bytes()[2:]}, nil)
	out := lossless.Optimize(t.Context(), src)
	require.Less(t, len(out), len(src))
	require.True(t, bytes.Contains(out, meta))
	checkPixels(t, src, out)
	require.True(t, bytes.Equal(out, lossless.Optimize(t.Context(), out)))
}

func pngChunk(kind string, value []byte) []byte {
	data := binary.BigEndian.AppendUint32(nil, uint32(len(value)))
	data = append(data, kind...)
	data = append(data, value...)
	return binary.BigEndian.AppendUint32(data, crc32.ChecksumIEEE(data[4:]))
}

func TestPNGKeepsTransparencyAndColorMetadata(t *testing.T) {
	src := testPNG(t)
	gamma := pngChunk("gAMA", binary.BigEndian.AppendUint32(nil, 45455))
	src = bytes.Join([][]byte{src[:33], gamma, src[33:]}, nil)
	out := lossless.Optimize(t.Context(), src)
	require.Less(t, len(out), len(src))
	require.True(t, bytes.Contains(out, gamma))
	checkPixels(t, src, out)
}

func TestLosslessWebP(t *testing.T) {
	img := image.NewNRGBA(image.Rect(0, 0, 160, 100))
	for y := range 100 {
		for x := range 160 {
			img.SetNRGBA(x, y, color.NRGBA{R: 10, G: 120, B: 200, A: 180})
		}
	}
	var b bytes.Buffer
	require.NoError(t, png.Encode(&b, img))
	url, out := upload(t, testService(t, dev), b.Bytes())
	require.Contains(t, url, ".webp")
	require.Less(t, len(out), b.Len())
	require.Equal(t, "WEBPVP8L", string(out[8:16]))
	checkPixels(t, b.Bytes(), out)
	again := lossless.Optimize(t.Context(), out)
	require.LessOrEqual(t, len(again), len(out))
	checkPixels(t, out, again)
}

func TestStaticGIF(t *testing.T) {
	frame := image.NewPaletted(image.Rect(0, 0, 160, 100), color.Palette{color.Black, color.White})
	var b bytes.Buffer
	require.NoError(t, gif.Encode(&b, frame, nil))
	// A solid GIF can be smaller than the corresponding WebP.
	require.True(t, bytes.Equal(b.Bytes(), lossless.Optimize(t.Context(), b.Bytes())))
	for y := range 100 {
		for x := 61; x < 160; x++ {
			frame.SetColorIndex(x, y, 1)
		}
	}
	b.Reset()
	require.NoError(t, gif.Encode(&b, frame, nil))
	out := lossless.Optimize(t.Context(), b.Bytes())
	require.Less(t, len(out), b.Len())
	checkPixels(t, b.Bytes(), out)
}

func TestPreserveOriginal(t *testing.T) {
	src := testPNG(t)
	var frames bytes.Buffer
	img := image.NewPaletted(image.Rect(0, 0, 160, 100), color.Palette{color.Black, color.White})
	require.NoError(t, gif.EncodeAll(&frames, &gif.GIF{
		Image: []*image.Paletted{img, img}, Delay: []int{1, 2}, LoopCount: -1,
	}))
	animation := pngChunk("acTL", []byte{0, 0, 0, 2, 0, 0, 0, 0})
	largeHeader := bytes.Clone(src[16:29])
	binary.BigEndian.PutUint32(largeHeader, 65535)
	binary.BigEndian.PutUint32(largeHeader[4:], 65535)
	for name, data := range map[string][]byte{
		"animated GIF":         frames.Bytes(),
		"APNG":                 bytes.Join([][]byte{src[:33], animation, src[33:]}, nil),
		"oversized dimensions": bytes.Join([][]byte{src[:8], pngChunk("IHDR", largeHeader), src[33:]}, nil),
		"truncated PNG":        src[:len(src)-6],
		"truncated JPEG":       {0xff, 0xd8, 0xff, 0xee, 0xff},
		"extended WebP":        []byte("RIFF\x12\x00\x00\x00WEBPVP8X\x0a\x00\x00\x00\x02\x00\x00\x00\x00\x00\x00\x00\x00\x00"),
		"other attachment":     []byte("text"),
		"empty":                nil,
	} {
		t.Run(name, func(t *testing.T) {
			require.True(t, bytes.Equal(data, lossless.Optimize(t.Context(), bytes.Clone(data))))
		})
	}
}
