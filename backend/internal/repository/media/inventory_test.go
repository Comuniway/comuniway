// SPDX-License-Identifier: MIT

package media

import (
	"context"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestInventoryAndCancelledRemoval(t *testing.T) {
	dir := t.TempDir()
	repo, err := NewMediaRepo(dir)
	require.NoError(t, err)
	imageName := strings.Repeat("a", 43) + ".png"
	file := filepath.Join(dir, imageName)
	require.NoError(t, os.WriteFile(file, []byte("original"), 0600))
	require.NoError(t, os.WriteFile(filepath.Join(dir, "tmp-partial"), []byte("partial"), 0600))
	require.NoError(t, os.WriteFile(filepath.Join(dir, "purge-staged"), []byte("staged"), 0600))
	require.NoError(t, os.Mkdir(filepath.Join(dir, strings.Repeat("b", 43)+".jpeg"), 0700))
	var inventory []FileInfo
	collect := func(batch []FileInfo) error { inventory = append(inventory, batch...); return nil }
	require.NoError(t, repo.Inventory(t.Context(), collect))
	require.Len(t, inventory, 1)
	require.Equal(t, imageName, inventory[0].Name)
	require.Equal(t, int64(8), inventory[0].Size)
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	require.ErrorIs(t, repo.Inventory(ctx, collect), context.Canceled)
	for _, bad := range []string{"../" + imageName, "tmp-partial", "purge-staged", imageName + ".invalid.png"} {
		_, err = repo.StageRemoval(bad, 8)
		require.ErrorIs(t, err, fs.ErrInvalid)
	}
	_, err = repo.StageRemoval(imageName, 7)
	require.ErrorIs(t, err, fs.ErrInvalid)
	finish, err := repo.StageRemoval(imageName, 8)
	require.NoError(t, err)
	require.NoFileExists(t, file)
	inventory = nil
	require.NoError(t, repo.Inventory(t.Context(), collect))
	require.Empty(t, inventory)
	require.NoError(t, finish(false))
	data, err := os.ReadFile(file)
	require.NoError(t, err)
	require.Equal(t, "original", string(data))
}

func TestRemovalRollbackPreservesReplacement(t *testing.T) {
	dir := t.TempDir()
	repo, err := NewMediaRepo(dir)
	require.NoError(t, err)
	name := strings.Repeat("r", 43)
	file := filepath.Join(dir, name)
	require.NoError(t, os.WriteFile(file, []byte("original"), 0600))
	finish, err := repo.StageRemoval(name, 8)
	require.NoError(t, err)
	require.NoError(t, os.WriteFile(file, []byte("new"), 0600))
	require.ErrorIs(t, finish(false), fs.ErrExist)
	data, err := os.ReadFile(file)
	require.NoError(t, err)
	require.Equal(t, "new", string(data))
}
