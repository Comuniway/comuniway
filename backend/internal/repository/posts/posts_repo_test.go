package posts_repo

import (
	"net/url"
	"testing"

	"github.com/samber/mo"
	"github.com/stretchr/testify/require"
)

func TestNormalizeTags(t *testing.T) {
	require.Equal(t, []string{"go", "c++", "c#", "привет"},
		normalizeTags([]string{" Go, C++ ", "go", " C# ", ",", "ПРИВЕТ", "Привет"}))
	require.Empty(t, normalizeTags([]string{"", " ", ",,"}))
}

func TestPostFileURLs(t *testing.T) {
	files := []url.URL{{Scheme: "https", Host: "example.com", Path: "/storage/media/фото.png"}}
	data, err := optionUrlsToJsonbArray(mo.Some(files))
	require.NoError(t, err)
	require.JSONEq(t, `["https://example.com/storage/media/%D1%84%D0%BE%D1%82%D0%BE.png"]`, string(data))
	restored, err := jsonbToUrls(data)
	require.NoError(t, err)
	require.Equal(t, files, restored)

	legacy, err := jsonbToUrls([]byte(`[{"Scheme":"https","Host":"example.com","Path":"/storage/media/фото.png"}]`))
	require.NoError(t, err)
	require.Equal(t, files, legacy)
}
