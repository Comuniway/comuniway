// SPDX-License-Identifier: MIT

// Package lossless prepares new uploads before their content-addressed URL is computed.
package lossless

import (
	"bytes"
	"context"
	"encoding/binary"
	"image"
	"image/color"
	"image/gif"
	"image/jpeg"
	"log"
	"net/http"
	"reflect"

	"github.com/HugoSmits86/nativewebp"
	"golang.org/x/image/webp"

	"github.com/comuniway/comuniway/backend/internal/lib/lossless/internal/jpegopt"
)

// Bound the work before decoding. WebP encoding uses several scratch arrays per pixel.
const (
	maxSide       = 8192
	maxJPEGPixels = 16 << 20
	maxPNGPixels  = 4 << 20
	maxWebPPixels = 2 << 20
)

func fits(c image.Config, pixels int) bool {
	return c.Width > 0 && c.Height > 0 && c.Width <= maxSide && c.Height <= maxSide && c.Width*c.Height <= pixels
}

// Optimize keeps the original bytes unless a smaller representation is verified.
// The caller limits the compressed input size and concurrent operations.
func Optimize(ctx context.Context, src []byte) (result []byte) {
	defer func() {
		if recover() != nil {
			log.Print("Image optimization failed, retaining original upload")
			result = src
		}
	}()
	if ctx.Err() != nil {
		return src
	}
	switch http.DetectContentType(src) {
	case "image/jpeg":
		return optimizeJPEG(ctx, src)
	case "image/png":
		return optimizePNG(ctx, src)
	case "image/gif":
		return optimizeGIF(src)
	case "image/webp":
		return optimizeWebP(src)
	}
	return src
}

func optimizeJPEG(ctx context.Context, src []byte) []byte {
	cfg, err := jpeg.DecodeConfig(bytes.NewReader(src))
	if err != nil || !fits(cfg, maxJPEGPixels) {
		return src
	}
	// Repack the scan with optimized Huffman codes. Never quantize JPEG a second time.
	out, ok := jpegopt.OptimizeJPEG(src)
	if !ok || len(out) >= len(src) || ctx.Err() != nil {
		return src
	}
	before, err := jpeg.Decode(bytes.NewReader(src))
	if err != nil || ctx.Err() != nil {
		return src
	}
	after, err := jpeg.Decode(bytes.NewReader(out))
	// Compare the native planes (including subsampling) without an RGB conversion.
	if err != nil || !reflect.DeepEqual(before, after) {
		return src
	}
	return out
}

func optimizeGIF(src []byte) []byte {
	// A non-square pixel aspect ratio or an application extension (ICC,
	// looping, XMP) cannot be carried across by the simple WebP encoder.
	if len(src) < 13 || src[12] != 0 || bytes.Contains(src, []byte{0x21, 0xff, 0x0b}) {
		return src
	}
	cfg, err := gif.DecodeConfig(bytes.NewReader(src))
	if err != nil || !fits(cfg, maxWebPPixels) {
		return src
	}
	// Decode exactly one frame. A second frame, extension or partial canvas
	// must not be flattened. DecodeAll would allocate unbounded frames.
	r := bytes.NewReader(src)
	first, err := gif.Decode(r)
	if err != nil || r.Len() != 1 || src[len(src)-1] != 0x3b ||
		first.Bounds() != image.Rect(0, 0, cfg.Width, cfg.Height) {
		return src
	}
	return smallerWebP(first, src)
}

func optimizeWebP(src []byte) []byte {
	// Only a standalone lossless VP8L chunk. Never flatten animations, lose
	// extended metadata, or convert an already lossy VP8 frame through RGB.
	if len(src) < 25 || string(src[12:16]) != "VP8L" ||
		uint64(binary.LittleEndian.Uint32(src[4:8])) != uint64(len(src)-8) {
		return src
	}
	size := uint64(binary.LittleEndian.Uint32(src[16:20]))
	if size+size%2 != uint64(len(src)-20) {
		return src
	}
	cfg, err := webp.DecodeConfig(bytes.NewReader(src))
	if err != nil || !fits(cfg, maxWebPPixels) {
		return src
	}
	img, err := webp.Decode(bytes.NewReader(src))
	if err != nil {
		return src
	}
	return smallerWebP(img, src)
}

func smallerWebP(img image.Image, best []byte) []byte {
	var buf bytes.Buffer
	if err := nativewebp.Encode(&buf, img, nil); err != nil || buf.Len() >= len(best) {
		return best
	}
	// Check the result using a separate decoder, including RGB under zero alpha.
	decoded, err := webp.Decode(bytes.NewReader(buf.Bytes()))
	if err != nil || !samePixels(img, decoded) {
		return best
	}
	return buf.Bytes()
}

// Both inputs have at most 8 bits per channel. Do not compare premultiplied
// colors, which lose precision for translucent and transparent pixels.
func samePixels(src, dst image.Image) bool {
	if src.Bounds() != dst.Bounds() {
		return false
	}
	if a, ok := src.(*image.NRGBA); ok {
		if b, ok := dst.(*image.NRGBA); ok && a.Stride == b.Stride {
			return bytes.Equal(a.Pix, b.Pix)
		}
	}
	r := src.Bounds()
	for y := r.Min.Y; y < r.Max.Y; y++ {
		for x := r.Min.X; x < r.Max.X; x++ {
			if color.NRGBAModel.Convert(src.At(x, y)) != color.NRGBAModel.Convert(dst.At(x, y)) {
				return false
			}
		}
	}
	return true
}
