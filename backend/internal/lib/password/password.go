// SPDX-License-Identifier: MIT
// Copyright 2026 Alex Syrnikov <alex19srv@gmail.com>

package password

import (
	"context"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/comuniway/comuniway/backend/internal/lib/utils"

	"golang.org/x/crypto/argon2"
)

type argon2Params struct {
	TimeCost   uint32
	MemoryCost uint32
	Threads    uint8
}
type argon2Config struct {
	argon2Params
	Salt      []byte
	HashRaw   []byte
	KeyLength uint32
}

var (
	defaultParams = argon2Params{
		TimeCost:   1,
		MemoryCost: 64 * 1024,
		Threads:    4,
	}
)

const (
	DefaultKeyLength uint32 = 32
)

// At the configured 64 MiB per operation, keep concurrent Argon2 jobs bounded.
var workers = make(chan struct{}, 2)

func acquire(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	select {
	case workers <- struct{}{}:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// ValidNew is never called when checking an existing credential. Keep the
// exact input for hashing, including spaces, non-Latin letters and emoji.
func ValidNew(value string) bool {
	n := utf8.RuneCountInString(value)
	if n < 15 || n > 128 || !utf8.ValidString(value) || strings.ContainsRune(value, 0) {
		return false
	}
	normalized := strings.ToLower(strings.TrimSpace(value))
	if normalized == "" || denied[normalized] {
		return false
	}
	// Single repeated characters and whole repeated keyboard sequences.
	letters := []rune(normalized)
	if len(letters) < 2 {
		return false
	}
	for size := 1; size <= min(6, len(letters)/2); size++ {
		if len(letters)%size == 0 && strings.Repeat(string(letters[:size]), len(letters)/size) == normalized {
			return false
		}
	}
	return true
}

// DeriveKey uses a salt independent from the stored login verifier. Knowing
// the database password hash is not sufficient to decrypt a TOTP seed.
func DeriveKey(ctx context.Context, value string, salt []byte) ([]byte, error) {
	if len(salt) != 16 {
		return nil, errors.New("invalid encryption salt")
	}
	if err := acquire(ctx); err != nil {
		return nil, err
	}
	defer func() { <-workers }()
	// Version 1 of the encrypted envelope fixes these parameters independently
	// of future changes to the login hash.
	return argon2.IDKey([]byte(value), salt, 1, 64*1024, 4, 32), nil
}

func Hash(ctx context.Context, password string) (string, error) {
	if err := acquire(ctx); err != nil {
		return "", err
	}
	defer func() { <-workers }()
	salt := utils.RandomBytes(32)

	hash := argon2.IDKey([]byte(password), salt,
		defaultParams.TimeCost, defaultParams.MemoryCost, defaultParams.Threads, DefaultKeyLength)

	encodedHash := fmt.Sprintf(
		"$argon2id$v=%d$m=%d,t=%d,p=%d$%s$%s",
		argon2.Version,
		defaultParams.MemoryCost,
		defaultParams.TimeCost,
		defaultParams.Threads,
		base64.RawStdEncoding.EncodeToString(salt),
		base64.RawStdEncoding.EncodeToString(hash),
	)

	return encodedHash, nil
}

func parseArgon2Hash(encodedHash string) (*argon2Config, error) {
	components := strings.Split(encodedHash, "$")
	if len(components) != 6 || components[0] != "" {
		return nil, errors.New("invalid hash format structure")
	}

	if components[1] != "argon2id" || components[2] != fmt.Sprintf("v=%d", argon2.Version) {
		return nil, errors.New("unsupported algorithm variant")
	}

	config := argon2Config{}
	n, err := fmt.Sscanf(components[3], "m=%d,t=%d,p=%d", &config.MemoryCost, &config.TimeCost, &config.Threads)
	if err != nil || n != 3 || config.Threads < 1 || config.Threads > 8 ||
		config.TimeCost < 1 || config.TimeCost > 6 || config.MemoryCost < 8*uint32(config.Threads) ||
		config.MemoryCost > defaultParams.MemoryCost ||
		components[3] != fmt.Sprintf("m=%d,t=%d,p=%d", config.MemoryCost, config.TimeCost, config.Threads) {
		return nil, errors.New("invalid password hash parameters")
	}

	salt, err := base64.RawStdEncoding.DecodeString(components[4])
	if err != nil {
		return nil, fmt.Errorf("salt decoding failed: %w", err)
	}
	config.Salt = salt

	hash, err := base64.RawStdEncoding.DecodeString(components[5])
	if err != nil {
		return nil, fmt.Errorf("hash decoding failed: %w", err)
	}
	if len(salt) < 16 || len(salt) > 64 || len(hash) != int(DefaultKeyLength) {
		return nil, errors.New("invalid password hash length")
	}
	config.HashRaw = hash
	config.KeyLength = uint32(len(hash))

	return &config, nil
}

func Verify(ctx context.Context, storedHash, providedPassword string) (bool, error) {
	config, err := parseArgon2Hash(storedHash)
	if err != nil {
		return false, err
	}
	if err := acquire(ctx); err != nil {
		return false, err
	}
	defer func() { <-workers }()
	computedHash := argon2.IDKey(
		[]byte(providedPassword),
		config.Salt,
		config.TimeCost,
		config.MemoryCost,
		config.Threads,
		config.KeyLength,
	)

	match := subtle.ConstantTimeCompare(config.HashRaw, computedHash) == 1

	return match, nil
}
