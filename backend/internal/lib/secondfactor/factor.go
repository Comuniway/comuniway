// SPDX-License-Identifier: MIT

// Package secondfactor keeps credentials out of the database in clear text.
// Password rotation rewraps the same TOTP seed. Offline codes can only
// decrypt their own copy, and a login verifier is never an encryption key.
package secondfactor

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base32"
	"encoding/base64"
	"errors"
	"fmt"
	"image/png"
	"strings"
	"time"

	"github.com/comuniway/comuniway/backend/internal/lib/password"
	"github.com/pquerna/otp"
	"github.com/pquerna/otp/totp"
)

var ErrInvalid = errors.New("invalid second factor")

func New(name string) (secret, qr string, err error) {
	key, err := totp.Generate(totp.GenerateOpts{Issuer: "Comuniway dev", AccountName: name, Period: 30, SecretSize: 20, Digits: otp.DigitsSix, Algorithm: otp.AlgorithmSHA1})
	if err != nil {
		return "", "", err
	}
	img, err := key.Image(288, 288)
	if err != nil {
		return "", "", err
	}
	var buf bytes.Buffer
	if err = png.Encode(&buf, img); err != nil {
		return "", "", err
	}
	return key.Secret(), base64.StdEncoding.EncodeToString(buf.Bytes()), nil
}

// Use the library's constant-time check for each adjacent 30 s time step.
// Return the exact step to consume atomically with the protected change.
func Step(seed, code string, now time.Time, last int64) (int64, error) {
	if len(code) != 6 {
		return 0, ErrInvalid
	}
	opts := totp.ValidateOpts{Period: 30, Digits: otp.DigitsSix, Algorithm: otp.AlgorithmSHA1}
	for _, offset := range []int64{0, -1, 1} {
		step := now.Unix()/30 + offset
		ok, err := totp.ValidateCustom(code, seed, time.Unix(step*30, 0), opts)
		if err != nil {
			return 0, err
		}
		if ok {
			if step <= last {
				return 0, ErrInvalid
			}
			return step, nil
		}
	}
	return 0, ErrInvalid
}

func envelope(key []byte) (cipher.AEAD, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCMWithRandomNonce(block)
}

func aad(id int, mode string) []byte {
	return []byte(fmt.Sprintf("comuniway/dev/v1/%d/%s", id, mode))
}

func Protect(ctx context.Context, id int, pass, seed string) ([]byte, error) {
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return nil, err
	}
	key, err := password.DeriveKey(ctx, pass, salt)
	if err != nil {
		return nil, err
	}
	defer clear(key)
	box, err := envelope(key)
	if err != nil {
		return nil, err
	}
	return box.Seal(salt, nil, []byte(seed), aad(id, "authenticator")), nil
}

func Open(ctx context.Context, id int, pass string, body []byte) (string, error) {
	if len(body) < 16 {
		return "", ErrInvalid
	}
	key, err := password.DeriveKey(ctx, pass, body[:16])
	if err != nil {
		return "", err
	}
	defer clear(key)
	box, err := envelope(key)
	if err != nil {
		return "", err
	}
	plain, err := box.Open(nil, nil, body[16:], aad(id, "authenticator"))
	if err != nil {
		return "", ErrInvalid
	}
	return string(plain), nil
}

func Normalize(code string) string {
	return strings.ToUpper(strings.NewReplacer("-", "", " ", "").Replace(strings.TrimSpace(code)))
}

func Digest(code string) []byte {
	sum := sha256.Sum256([]byte(Normalize(code)))
	return sum[:]
}

func recoveryBox(code string) (cipher.AEAD, error) {
	key, err := hkdf.Key(sha256.New, []byte(Normalize(code)), nil, "Comuniway recovery envelope v1", 32)
	if err != nil {
		return nil, err
	}
	defer clear(key)
	return envelope(key)
}

func NewCode(id int, seed string) (string, []byte, error) {
	raw := make([]byte, 20)
	if _, err := rand.Read(raw); err != nil {
		return "", nil, err
	}
	s := base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(raw)
	code := s[:8] + "-" + s[8:16] + "-" + s[16:24] + "-" + s[24:]
	if seed == "" {
		return code, nil, nil
	}
	box, err := recoveryBox(code)
	if err != nil {
		return "", nil, err
	}
	return code, box.Seal(nil, nil, []byte(seed), aad(id, "recovery")), nil
}

func Recover(id int, code string, wrapped []byte) (string, error) {
	box, err := recoveryBox(code)
	if err != nil {
		return "", err
	}
	plain, err := box.Open(nil, nil, wrapped, aad(id, "recovery"))
	if err != nil {
		return "", ErrInvalid
	}
	return string(plain), nil
}
