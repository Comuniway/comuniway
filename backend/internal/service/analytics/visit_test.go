// SPDX-License-Identifier: MIT

package analytics

import (
	"testing"
	"time"
	"uuid"

	"github.com/comuniway/comuniway/backend/internal/service/model"
	"github.com/stretchr/testify/require"
)

func TestPrepareVisit(t *testing.T) {
	now := time.Now()
	batch := model.AnalyticsVisitBatchInsert{
		ClientBatchID: uuid.NewV7(), VisitorID: uuid.NewV7(), SessionID: uuid.NewV7(),
		Device: "tablet", Source: "search", ReferrerDomain: "www.google.co.uk",
		UTMSource: "google", UTMMedium: "organic", UTMCampaign: "spring_2027",
		ActiveDurationMs: 500, VisibleDurationMs: 1000, BatchStartAt: now.Add(-time.Second), BatchEndAt: now,
	}
	require.True(t, prepareVisit(&batch, now))
	fast := batch
	fast.BatchStartAt = fast.BatchStartAt.Add(2 * time.Minute)
	fast.BatchEndAt = fast.BatchEndAt.Add(2 * time.Minute)
	require.True(t, prepareVisit(&fast, now))
	require.Equal(t, now, fast.BatchEndAt)
	require.Equal(t, time.Second, fast.BatchEndAt.Sub(fast.BatchStartAt))
	require.True(t, batch.IsMobile)
	require.Equal(t, "google.co.uk", batch.ReferrerDomain)
	for name, invalid := range map[string]func(*model.AnalyticsVisitBatchInsert){
		"partial id":    func(b *model.AnalyticsVisitBatchInsert) { b.VisitorID = uuid.UUID{} },
		"duplicate id":  func(b *model.AnalyticsVisitBatchInsert) { b.ClientBatchID = b.SessionID },
		"duration":      func(b *model.AnalyticsVisitBatchInsert) { b.ActiveDurationMs = 1001 },
		"excess time":   func(b *model.AnalyticsVisitBatchInsert) { b.VisibleDurationMs = 1001 },
		"reversed time": func(b *model.AnalyticsVisitBatchInsert) { b.BatchStartAt = now.Add(time.Hour) },
		"future": func(b *model.AnalyticsVisitBatchInsert) {
			b.BatchEndAt = now.Add(time.Hour)
			b.BatchStartAt = b.BatchEndAt.Add(-time.Second)
		},
		"invalid source": func(b *model.AnalyticsVisitBatchInsert) { b.Source = "bot" },
		"device details": func(b *model.AnalyticsVisitBatchInsert) { b.Device = "iPhone 13" },
		"referrer URL":   func(b *model.AnalyticsVisitBatchInsert) { b.ReferrerDomain = "https://example.com/q?private" },
		"name":           func(b *model.AnalyticsVisitBatchInsert) { b.UTMSource = "John Doe" },
		"phone":          func(b *model.AnalyticsVisitBatchInsert) { b.UTMMedium = "person1234567890" },
		"email":          func(b *model.AnalyticsVisitBatchInsert) { b.UTMCampaign = "name@example.com" },
		"credential":     func(b *model.AnalyticsVisitBatchInsert) { b.UTMCampaign = "token_abcd" },
	} {
		t.Run(name, func(t *testing.T) { b := batch; invalid(&b); require.False(t, prepareVisit(&b, now)) })
	}
	for _, host := range []string{"127.0.0.1", "10.0.0.2", "localhost", "intranet.local", "dev.comuniway.com", "foo@example.com", "private.example.com/query"} {
		require.Empty(t, externalDomain(host))
	}
}
