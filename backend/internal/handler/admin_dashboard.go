// SPDX-License-Identifier: MIT

package handler

import (
	"context"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
)

func dashboardCounts(r db.DashboardTrendRow) api.AdminDashboardCounts {
	return api.AdminDashboardCounts{
		Registrations: int(r.Registrations), Active: int(r.Active), Posts: int(r.Posts),
		Comments: int(r.Comments), Signals: int(r.Signals),
		Views:         api.NewOptInt(int(r.Views)),
		Reactions:     api.NewOptInt(int(r.Reactions)),
		Returning:     api.NewOptInt(int(r.ReturningMembers)),
		NewAuthors:    api.NewOptInt(int(r.NewAuthors)),
		Decisions:     api.NewOptInt(int(r.Decisions)),
		Appeals:       api.NewOptInt(int(r.Appeals)),
		MedianSeconds: api.NewOptInt(int(r.MedianSeconds)),
		Visits:        api.NewOptInt(int(r.Visits)), MobileVisits: api.NewOptInt(int(r.MobileVisits)), Reports: api.NewOptInt(int(r.Reports)),
	}
}

func (h *OgenHandler) AdminDashboardGet(ctx context.Context, p api.AdminDashboardGetParams) (api.AdminDashboardGetRes, error) {
	data, err := h.admin.Dashboard(ctx, adminSession(ctx), string(p.Period))
	if err != nil {
		return nil, err
	}
	out := &api.AdminDashboard{
		Since: data.Window.CurrentStart.Time, Until: data.Window.EndTime.Time,
		PreviousSince: data.Window.PreviousStart.Time, PreviousUntil: data.Window.PreviousEnd.Time,
		Current: dashboardCounts(data.Current), Previous: dashboardCounts(data.Previous),
		PendingReports: int(data.Open.PendingReports), PendingAppeals: int(data.Open.PendingAppeals),
		Series:     make([]api.AdminDashboardCounts, len(data.Series)),
		Comparison: make([]api.AdminDashboardCounts, len(data.Comparison)),
		Latest:     make([]api.AdminDashboardEvent, len(data.Latest)),
	}
	out.OpenTickets.SetTo(int(data.Open.OpenTickets))
	out.Sections = make([]api.AdminDashboardCategory, len(data.Sections))
	for i, row := range data.Sections {
		out.Sections[i] = api.AdminDashboardCategory{ID: int(row.ID), Name: row.Name, Posts: int(row.Posts), Comments: int(row.Comments), Views: int(row.Views)}
	}
	out.TopAuthors = make([]api.AdminDashboardRank, 0, 5)
	out.TopTags = make([]api.AdminDashboardRank, 0, 5)
	for _, row := range data.Rankings {
		item := api.AdminDashboardRank{Name: row.Name, Count: int(row.PostCount)}
		if row.IsAuthor {
			out.TopAuthors = append(out.TopAuthors, item)
		} else {
			out.TopTags = append(out.TopTags, item)
		}
	}
	if data.Capacity > 0 {
		out.DiskTotal.SetTo(data.Capacity)
		out.DiskAvailable.SetTo(data.Available)
	}
	for i, r := range data.Latest {
		out.Latest[i] = api.AdminDashboardEvent{ID: r.EventID, At: r.HappenedAt.Time, Actor: r.Actor, Action: r.Action, Label: r.Label}
	}
	for i, r := range data.Series {
		out.Series[i] = dashboardCounts(r)
		out.Comparison[i] = dashboardCounts(data.Comparison[i])
	}
	return out, nil
}

func (h *OgenHandler) AdminDashboardDetails(ctx context.Context, p api.AdminDashboardDetailsParams) (api.AdminDashboardDetailsRes, error) {
	size := p.Limit.Or(20)
	rows, total, err := h.admin.DashboardDetails(ctx, adminSession(ctx), string(p.Period), db.DashboardDetailsParams{
		Metric: string(p.Metric), PageSize: int32(size), PageOffset: int32((p.Page.Or(1) - 1) * size),
	})
	if err != nil {
		return nil, err
	}
	out := &api.AdminDashboardDetailsPage{Total: total, Items: make([]api.AdminDashboardDetail, len(rows))}
	for i, r := range rows {
		out.Items[i] = api.AdminDashboardDetail{ID: int(r.ID), Author: r.Author, Label: r.Label, At: r.Instant.Time}
	}
	return out, nil
}
