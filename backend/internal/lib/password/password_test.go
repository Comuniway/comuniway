// SPDX-License-Identifier: MIT

package password

import (
	"context"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestPasswordRules(t *testing.T) {
	for _, value := range []string{"abc1234", "onlyletters", "ABCDEFG1", strings.Repeat("x", 128) + "1", "a1🙂🙂🙂"} {
		require.False(t, ValidNew(value))
	}
	for _, value := range []string{"a1🙂🙂🙂🙂🙂🙂", "a1привет", strings.Repeat("x", 127) + "1"} {
		require.True(t, ValidNew(value))
	}
}

func TestVerifyExistingPassword(t *testing.T) {
	ctx := t.Context()
	hash, err := Hash(ctx, "existing password")
	require.NoError(t, err)
	ok, err := Verify(ctx, hash, "existing password")
	require.NoError(t, err)
	require.True(t, ok)
	for _, bad := range []string{"", strings.Replace(hash, "v=19", "v=0", 1), strings.Replace(hash, "p=4", "p=0", 1), strings.Replace(hash, "t=1", "t=0", 1), strings.Replace(hash, "m=65536", "m=0", 1)} {
		ok, err := Verify(ctx, bad, "example")
		require.Error(t, err)
		require.False(t, ok)
	}
	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	_, err = Hash(cancelled, "example")
	require.ErrorIs(t, err, context.Canceled)
	_, err = Verify(cancelled, hash, "example")
	require.ErrorIs(t, err, context.Canceled)
}
