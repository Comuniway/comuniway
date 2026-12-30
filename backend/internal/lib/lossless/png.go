// SPDX-License-Identifier: MIT

package lossless

import (
	"bytes"
	"context"
	"encoding/binary"
	"image"
	"image/png"
	"reflect"
)

func optimizePNG(ctx context.Context, src []byte) []byte {
	cfg, err := png.DecodeConfig(bytes.NewReader(src))
	if err != nil || !fits(cfg, maxPNGPixels) {
		return src
	}
	parts, ok := pngParts(src)
	if !ok {
		return src
	}
	img, err := png.Decode(bytes.NewReader(src))
	if err != nil || ctx.Err() != nil {
		return src
	}
	best := smallerPNG(img, src, parts)
	if !parts.hasMetadata && src[24] <= 8 && fits(cfg, maxWebPPixels) && ctx.Err() == nil {
		best = smallerWebP(img, best)
	}
	return best
}

// Replace only the compressed scanlines. All other chunks, including ICC,
// gamma, EXIF orientation, transparency and palette, remain byte-for-byte intact.
func smallerPNG(img image.Image, src []byte, orig pngLayout) []byte {
	var buf bytes.Buffer
	var enc png.Encoder
	// Reserve the slowest deflate pass for small images that cannot use WebP.
	if orig.hasMetadata && img.Bounds().Dx()*img.Bounds().Dy() <= 1<<20 {
		enc.CompressionLevel = png.BestCompression
	}
	if err := enc.Encode(&buf, img); err != nil {
		return src
	}
	encoded := buf.Bytes()
	parts, ok := pngParts(encoded)
	if !ok || !bytes.Equal(src[8:33], encoded[8:33]) {
		return src // different IHDR (e.g. bit depth, color type or interlacing)
	}
	body := encoded[parts.start:parts.end]
	if len(body) >= orig.end-orig.start {
		return src
	}
	out := bytes.Join([][]byte{src[:orig.start], body, src[orig.end:]}, nil)
	decoded, err := png.Decode(bytes.NewReader(out))
	if err != nil || !reflect.DeepEqual(img, decoded) {
		return src
	}
	return out
}

type pngLayout struct {
	start, end  int // contiguous IDAT chunks, including headers and checksums
	hasMetadata bool
}

// Walk chunk boundaries rather than searching for markers inside compressed
// data. The PNG decoder validates the pixel stream and chunk checksums.
func pngParts(data []byte) (pngLayout, bool) {
	var p pngLayout
	for i := 8; i+12 <= len(data); {
		size := int64(binary.BigEndian.Uint32(data[i:]))
		if size > int64(len(data)-i-12) {
			return p, false
		}
		next := i + 12 + int(size)
		switch string(data[i+4 : i+8]) {
		case "IHDR", "PLTE", "tRNS":
		case "acTL", "fcTL", "fdAT":
			return p, false // APNG
		case "IDAT":
			if p.start == 0 {
				p.start = i
			} else if p.end != i {
				return p, false
			}
			p.end = next
		case "IEND":
			return p, next == len(data) && p.start >= 33
		default:
			p.hasMetadata = true
		}
		i = next
	}
	return p, false
}
