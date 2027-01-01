// SPDX-License-Identifier: MIT

package handler

import (
	"context"
	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
)

func (h *OgenHandler) GetStaffQuality(ctx context.Context) (api.GetStaffQualityRes, error) {
	items, alerts, err := h.admin.Quality(ctx, adminSession(ctx))
	if err != nil {
		return nil, err
	}
	out := &api.StaffQuality{Items: make([]api.StaffMetrics, len(items)), Alerts: make([]api.StaffWarning, len(alerts))}
	for i, v := range items {
		m := api.StaffMetrics{UserId: v.UserID, Reviewed: v.Reviewed, AverageMinutes: v.AverageMinutes, Overdue: v.Overdue, Sanctions: v.Sanctions, Appealed: v.Appealed, Reversed: v.Reversed, MistakenHides: v.MistakenHides}
		m.RecentCases, m.RecentTemporaryBans, m.RecentPermanentBans = v.RecentCases, v.RecentTemporaryBans, v.RecentPermanentBans
		if v.LastActivity != nil {
			m.LastActivity.SetTo(*v.LastActivity)
		} else {
			m.LastActivity.SetToNull()
		}
		out.Items[i] = m
	}
	for i, v := range alerts {
		out.Alerts[i] = api.StaffWarning{UserId: v.UserID, Message: v.Message, CreatedAt: v.CreatedAt}
	}
	return out, nil
}
