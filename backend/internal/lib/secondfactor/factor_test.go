// SPDX-License-Identifier: MIT

package secondfactor

import (
	"strings"
	"testing"
	"time"

	"github.com/pquerna/otp/totp"
	"github.com/stretchr/testify/require"
)

func TestDeviceClockAndOneUse(t *testing.T) {
	// Fixed, synthetic fixture so the replay test never depends on wall time.
	const seed = "JBSWY3DPEHPK3PXP"
	now := time.Unix(1700000000, 0)
	for _, offset := range []int64{-2, -1, 0, 1, 2} {
		step := now.Unix()/30 + offset
		code, err := totp.GenerateCode(seed, time.Unix(step*30, 0))
		require.NoError(t, err)
		used, e := Step(seed, code, now, -1)
		if offset < -1 || offset > 1 {
			require.ErrorIs(t, e, ErrInvalid)
			continue
		}
		require.NoError(t, e)
		require.Equal(t, step, used)
		_, e = Step(seed, code, now, used)
		require.ErrorIs(t, e, ErrInvalid)
	}
}

func TestFactorBinding(t *testing.T) {
	seed, _, err := New("test-device")
	require.NoError(t, err)
	pass := "Temporary fixture phrase"
	body, err := Protect(t.Context(), 7, pass, seed)
	require.NoError(t, err)
	result, err := Open(t.Context(), 7, pass, body)
	require.NoError(t, err)
	require.True(t, result == seed)
	_, err = Open(t.Context(), 8, pass, body)
	require.ErrorIs(t, err, ErrInvalid)
	_, err = Open(t.Context(), 7, pass+"other", body)
	require.ErrorIs(t, err, ErrInvalid)
	_, err = Open(t.Context(), 7, pass, body[:8])
	require.ErrorIs(t, err, ErrInvalid)
	body[len(body)-1] ^= 1
	_, err = Open(t.Context(), 7, pass, body)
	require.ErrorIs(t, err, ErrInvalid)

	code, envelope, err := NewCode(7, seed)
	require.NoError(t, err)
	typed := strings.ToLower(strings.ReplaceAll(code, "-", " "))
	require.Equal(t, Digest(code), Digest(typed))
	recovered, err := Recover(7, typed, envelope)
	require.NoError(t, err)
	require.True(t, seed == recovered)
	_, err = Recover(8, typed, envelope)
	require.ErrorIs(t, err, ErrInvalid)
	_, err = Recover(7, typed+"x", envelope)
	require.ErrorIs(t, err, ErrInvalid)
}
