// SPDX-License-Identifier: MIT

package admin

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

func TestServerMonitorHistogram(t *testing.T) {
	m := serverMonitor{minutes: make(map[time.Time]*serverAggregate)}
	at := time.Date(2026, 1, 1, 23, 59, 0, 0, time.UTC)
	for range 19 {
		m.record(at, 200, 7*time.Millisecond+1)
	}
	m.record(at.Add(time.Minute), 503, time.Second)
	a := m.minutes[at]
	b := m.minutes[at.Add(time.Minute)]
	require.Empty(t, (&serverAggregate{}).bins())
	require.Equal(t, []int64{0, 0, 0, 0, 0, 0, 19}, a.bins())
	a.add(b)
	require.EqualValues(t, 20, a.Requests)
	require.EqualValues(t, 1, a.Errors)
	require.EqualValues(t, 10, a.point(0).P95MS)
	a.add(b)
	require.EqualValues(t, 1000, a.point(0).P95MS)
}

func TestServerMonitorDoesNotChangeResponse(t *testing.T) {
	m := serverMonitor{minutes: make(map[time.Time]*serverAggregate)}
	h := m.middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
		_, _ = w.Write([]byte("unchanged"))
	}))
	for _, path := range []string{"/api/version", "/storage/media/item", "/"} {
		response := httptest.NewRecorder()
		h.ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
		require.Equal(t, 502, response.Code)
		require.Equal(t, "unchanged", response.Body.String())
	}
	require.Len(t, m.minutes, 1)
	for _, v := range m.minutes {
		require.EqualValues(t, 1, v.Requests)
		require.EqualValues(t, 1, v.Errors)
	}
}

func TestServerPointWeightsSamplesAndIgnoresMissingCPU(t *testing.T) {
	var total serverAggregate
	for _, v := range []serverAggregate{
		{cpuCount: 2, cpuSum: 120, ServerPoint: ServerPoint{Samples: 2, PeakMemoryBytes: 10, PeakConnections: 2}},
		{cpuCount: 1, cpuSum: 30, ServerPoint: ServerPoint{Samples: 1, PeakMemoryBytes: 7, PeakConnections: 3}},
		{ServerPoint: ServerPoint{Samples: 1}},
	} {
		total.add(&v)
	}
	p := total.point(6)
	require.EqualValues(t, 4, p.Samples)
	require.EqualValues(t, 6, p.Expected)
	require.EqualValues(t, 10, p.PeakMemoryBytes)
	require.EqualValues(t, 3, p.PeakConnections)
	require.EqualValues(t, 50, *p.CPUPercent)
	require.Nil(t, (&serverAggregate{}).point(0).CPUPercent)
}
