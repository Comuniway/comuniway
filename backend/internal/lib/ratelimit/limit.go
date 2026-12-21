// SPDX-License-Identifier: MIT

// Package ratelimit bounds attempts in process-local fixed windows.
package ratelimit

import (
	"sync"
	"time"
)

// A full map rejects new keys until the next sweep. Neither rejected
// requests nor retries extend the end of an existing window.
const maxKeys = 16384

type window struct {
	count int
	end   time.Time
}

type Limiter struct {
	mu        sync.Mutex
	entries   map[string]window
	limit     int
	period    time.Duration
	nextSweep time.Time
	now       func() time.Time
}

type Limited struct {
	RetryAfter time.Duration
}

func (e *Limited) Error() string { return "too many attempts" }

func New(limit int, period time.Duration) *Limiter {
	return &Limiter{entries: make(map[string]window), limit: limit, period: period, now: time.Now}
}

func (l *Limiter) Take(key string) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	if !now.Before(l.nextSweep) {
		for k, w := range l.entries {
			if !now.Before(w.end) {
				delete(l.entries, k)
			}
		}
		l.nextSweep = now.Add(min(l.period, time.Minute))
	}
	w, exists := l.entries[key]
	if !exists && len(l.entries) >= maxKeys {
		return &Limited{RetryAfter: l.nextSweep.Sub(now)}
	}
	if !now.Before(w.end) {
		w = window{end: now.Add(l.period)}
	}
	if w.count >= l.limit {
		return &Limited{RetryAfter: w.end.Sub(now)}
	}
	w.count++
	l.entries[key] = w
	return nil
}

func (l *Limiter) Reset(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.entries, key)
}
