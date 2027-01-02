// SPDX-License-Identifier: MIT

package analytics

import (
	"errors"
	"net/netip"
	"regexp"
	"strings"
	"time"
	"uuid"

	"github.com/comuniway/comuniway/backend/internal/service/model"
	"golang.org/x/net/publicsuffix"
)

var (
	ErrInvalidBatch = errors.New("invalid analytics batch")
	hostLabel       = regexp.MustCompile("^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$")
	utmLabel        = regexp.MustCompile("^[a-z][a-z0-9_-]{0,47}$")
	sensitiveLabel  = regexp.MustCompile("[0-9]{7}|[a-z0-9]{24}|(^|[_-])(user|name|email|phone|pass(word)?|token|key|secret|sid|auth|jwt|session)([_-]|$)")
)

// Keep short campaign slugs only. In particular, never accept free-form text,
// URL parameters, e-mail addresses, phone numbers or arbitrary tracking IDs.
func validCampaign(value string) bool {
	return value == "" || (utmLabel.MatchString(value) && !sensitiveLabel.MatchString(value))
}

func externalDomain(value string) string {
	if value == "" || len(value) > 253 {
		return ""
	}
	if _, err := netip.ParseAddr(value); err == nil {
		return ""
	}
	for _, part := range strings.Split(value, ".") {
		if !hostLabel.MatchString(part) {
			return ""
		}
	}
	suffix, icann := publicsuffix.PublicSuffix(value)
	if !icann || suffix == "" {
		return ""
	}
	domain, err := publicsuffix.EffectiveTLDPlusOne(value)
	if err != nil || domain == "comuniway.com" {
		return ""
	}
	return domain
}

func prepareVisit(b *model.AnalyticsVisitBatchInsert, now time.Time) bool {
	span := b.BatchEndAt.Sub(b.BatchStartAt)
	if b.ClientBatchID == (uuid.UUID{}) || b.ActiveDurationMs < 0 ||
		b.VisibleDurationMs < b.ActiveDurationMs || span < 0 ||
		b.BatchEndAt.After(now.Add(5*time.Minute)) || b.BatchEndAt.Before(now.Add(-24*time.Hour)) {
		return false
	}
	if b.SessionID == (uuid.UUID{}) && b.VisitorID == (uuid.UUID{}) {
		// Old clients can include time spent in a background tab in the
		// interval. Never treat those batches as identified sessions.
		return b.Device == "" && b.Source == "" && b.ReferrerDomain == "" &&
			b.UTMSource == "" && b.UTMMedium == "" && b.UTMCampaign == "" &&
			span <= 24*time.Hour && b.VisibleDurationMs <= span.Milliseconds()+1000
	}
	if b.SessionID == (uuid.UUID{}) || b.VisitorID == (uuid.UUID{}) ||
		b.SessionID == b.VisitorID || b.ClientBatchID == b.VisitorID || b.ClientBatchID == b.SessionID ||
		span > 2*time.Minute || b.VisibleDurationMs > span.Milliseconds() {
		return false
	}
	// A fast client clock must not postpone "online" or put a real visit in
	// tomorrow's bucket. Keep the validated duration and don't revive old data.
	if b.BatchEndAt.After(now) {
		b.BatchStartAt = now.Add(-span)
		b.BatchEndAt = now
	}
	switch b.Device {
	case "desktop", "mobile", "tablet":
		b.IsMobile = b.Device != "desktop"
	default:
		return false
	}
	switch b.Source {
	case "direct", "search", "social", "referral":
	default:
		return false
	}
	if b.ReferrerDomain != "" {
		// If a suffix is unknown or private, omit the domain but keep the
		// visit. Reject URLs rather than attempting to salvage their host.
		if strings.ContainsAny(b.ReferrerDomain, "/?#:@") {
			return false
		}
		b.ReferrerDomain = externalDomain(b.ReferrerDomain)
	}
	return validCampaign(b.UTMSource) && validCampaign(b.UTMMedium) && validCampaign(b.UTMCampaign)
}
