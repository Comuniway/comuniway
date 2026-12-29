// SPDX-License-Identifier: MIT

package media_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"image"
	"image/color"
	"image/png"
	"io"
	"path"
	"testing"
	"testing/iotest"

	ht "github.com/ogen-go/ogen/http"
	"github.com/stretchr/testify/require"

	"github.com/comuniway/comuniway/backend/internal/handler"
	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	mediarepo "github.com/comuniway/comuniway/backend/internal/repository/media"
	"github.com/comuniway/comuniway/backend/internal/service/media"
)

const dev = "https://dev.comuniway.com"

func testService(t *testing.T, origin string) *media.MediaService {
	t.Helper()
	repo, err := mediarepo.NewMediaRepo(t.TempDir())
	require.NoError(t, err)
	return media.NewMediaService(origin, repo)
}

func upload(t *testing.T, svc *media.MediaService, data []byte) (string, []byte) {
	t.Helper()
	resp, err := handler.NewMediaHandler(svc).MediaUpload(t.Context(), &api.MediaUploadRequestMultipart{
		Content: ht.MultipartFile{Name: "picture.png", File: bytes.NewReader(data), Size: int64(len(data))},
	})
	require.NoError(t, err)
	require.IsType(t, &api.MediaUploadResponse{}, resp)
	saved := resp.(*api.MediaUploadResponse)
	require.Equal(t, "picture.png", saved.FileName)
	name := path.Base(saved.URL.Path)
	file, err := svc.MediaGet(name)
	require.NoError(t, err)
	defer file.Close()
	stored, err := io.ReadAll(file)
	require.NoError(t, err)
	sum := sha256.Sum256(stored)
	require.Equal(t, base64.RawURLEncoding.EncodeToString(sum[:])+path.Ext(name), name)
	return saved.URL.String(), stored
}

func TestUploadOnlyOnDev(t *testing.T) {
	src := testPNG(t)
	for _, origin := range []string{dev, dev + "/", "https://comuniway.com", "https://test1.comuniway.com", "https://dev.comuniway.com.example", "http://localhost:8080"} {
		t.Run(origin, func(t *testing.T) {
			svc := testService(t, origin)
			url, stored := upload(t, svc, src)
			require.True(t, svc.IsProfileImage(url))
			if origin != dev && origin != dev+"/" {
				require.True(t, bytes.Equal(src, stored))
				return
			}
			require.Less(t, len(stored), len(src))
			checkPixels(t, src, stored)
			again, _ := upload(t, svc, src)
			require.Equal(t, url, again)
			_, format, err := image.DecodeConfig(bytes.NewReader(stored))
			require.NoError(t, err)
			require.Equal(t, "."+format, path.Ext(url))
		})
	}
}

func TestUploadLimits(t *testing.T) {
	svc := testService(t, dev)
	data := make([]byte, media.MaxUploadBytes)
	_, stored := upload(t, svc, data)
	require.True(t, bytes.Equal(data, stored))
	resp, err := handler.NewMediaHandler(svc).MediaUpload(t.Context(), &api.MediaUploadRequestMultipart{
		Content: ht.MultipartFile{Size: media.MaxUploadBytes + 1},
	})
	require.NoError(t, err)
	require.IsType(t, &api.MediaUploadRequestEntityTooLarge{}, resp)

	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	_, err = svc.MediaUpload(ctx, bytes.NewReader(data))
	require.ErrorIs(t, err, context.Canceled)
	readErr := errors.New("upload interrupted")
	_, err = svc.MediaUpload(t.Context(), iotest.ErrReader(readErr))
	require.ErrorIs(t, err, readErr)
}

func testPNG(t *testing.T) []byte {
	t.Helper()
	img := image.NewNRGBA(image.Rect(0, 0, 128, 128))
	for y := range 128 {
		for x := range 128 {
			img.SetNRGBA(x, y, color.NRGBA{R: byte(x), G: 171, B: byte(y), A: byte(y * 2)})
		}
	}
	var buf bytes.Buffer
	enc := png.Encoder{CompressionLevel: png.NoCompression}
	require.NoError(t, enc.Encode(&buf, img))
	return buf.Bytes()
}

func checkPixels(t *testing.T, src, dst []byte) {
	t.Helper()
	a, _, err := image.Decode(bytes.NewReader(src))
	require.NoError(t, err)
	b, _, err := image.Decode(bytes.NewReader(dst))
	require.NoError(t, err)
	require.Equal(t, a.Bounds(), b.Bounds())
	for y := range a.Bounds().Dy() {
		for x := range a.Bounds().Dx() {
			if color.NRGBAModel.Convert(a.At(x, y)) != color.NRGBAModel.Convert(b.At(x, y)) {
				t.Fatalf("pixel differs at %d,%d", x, y)
			}
		}
	}
}
