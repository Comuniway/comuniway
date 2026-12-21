// SPDX-License-Identifier: MIT

package ratelimit

import (
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

func TestWindow(t *testing.T) {
	now := time.Unix(100, 0)
	limiter := New(2, time.Minute)
	limiter.now = func() time.Time { return now }
	require.NoError(t, limiter.Take("a"))
	require.NoError(t, limiter.Take("a"))
	now = now.Add(58 * time.Second)
	var denied *Limited
	require.ErrorAs(t, limiter.Take("a"), &denied)
	require.Equal(t, 2*time.Second, denied.RetryAfter)
	require.NoError(t, limiter.Take("b"))
	now = now.Add(2 * time.Second)
	require.NoError(t, limiter.Take("a"))
	require.NoError(t, limiter.Take("a"))
	limiter.Reset("a")
	require.NoError(t, limiter.Take("a"))
}

func TestConcurrentWindow(t *testing.T) {
	limiter := New(5, time.Minute)
	var allowed atomic.Int32
	var g sync.WaitGroup
	for range 64 {
		g.Go(func() {
			if limiter.Take("account") == nil {
				allowed.Add(1)
			}
		})
	}
	g.Wait()
	require.EqualValues(t, 5, allowed.Load())
}

func TestCapacityAndCleanup(t *testing.T) {
	limiter := New(1, time.Minute)
	now := time.Unix(100, 0)
	limiter.now = func() time.Time { return now }
	for i := range maxKeys {
		require.NoError(t, limiter.Take(strconv.Itoa(i)))
	}
	require.Error(t, limiter.Take("extra"))
	require.Len(t, limiter.entries, maxKeys)
	now = now.Add(time.Minute)
	require.NoError(t, limiter.Take("extra"))
	require.Len(t, limiter.entries, 1)
}
