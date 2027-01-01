// SPDX-License-Identifier: MIT

package handler

import (
	"context"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/repository/admin"
	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
)

func dashboardCounts(r db.DashboardTrendRow) api.AdminDashboardCounts {
	return api.AdminDashboardCounts{
		Registrations: int(r.Registrations), Active: int(r.Active), Posts: int(r.Posts),
		Comments: int(r.Comments), Signals: int(r.Signals),
		Views:     api.NewOptInt(int(r.Views)),
		Reactions: api.NewOptInt(int(r.Reactions)), Favorites: api.NewOptInt(int(r.Favorites)),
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
	out.Traffic.SetTo(dashboardTraffic(data.Traffic))
	out.Audience.SetTo(dashboardAudience(data.Audience))
	out.Server.SetTo(dashboardServer(data.Server))
	out.Moderation.SetTo(dashboardModeration(data.Moderation))
	out.Sections = make([]api.AdminDashboardCategory, len(data.Sections))
	for i, row := range data.Sections {
		out.Sections[i] = api.AdminDashboardCategory{ID: int(row.ID), Name: row.Name, Posts: int(row.Posts), Comments: int(row.Comments), Views: int(row.Views), Reactions: api.NewOptInt(int(row.Reactions)), Favorites: api.NewOptInt(int(row.Favorites))}
	}
	out.TopAuthors = make([]api.AdminDashboardRank, 0, 5)
	out.TopTags = make([]api.AdminDashboardRank, 0, 5)
	for _, row := range data.Rankings {
		item := api.AdminDashboardRank{Name: row.Name, Count: int(row.PostCount)}
		if row.IsAuthor {
			item.Comments.SetTo(int(row.Comments))
			item.Reactions.SetTo(int(row.Reactions))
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

func dashboardModeration(m admin.ModerationStats) api.AdminModerationStats {
	rows := make([]api.AdminModeratorStats, len(m.Moderators))
	for i, r := range m.Moderators {
		rows[i] = api.AdminModeratorStats{Name: r.Name, Checks: r.Checks, Warnings: r.Warnings, Transfers: r.Transfers}
	}
	return api.AdminModerationStats{Confirmed: m.Confirmed, Dismissed: m.Dismissed, Repeated: m.Repeated, Upheld: m.Upheld, Reversed: m.Reversed, Shortened: m.Shortened, Pending: m.Pending, Moderators: rows}
}

func dashboardTraffic(t admin.Traffic) api.AdminTraffic {
	ranks := func(list []admin.TrafficRank) []api.AdminDashboardRank {
		rows := make([]api.AdminDashboardRank, len(list))
		for i, r := range list {
			rows[i] = api.AdminDashboardRank{Name: r.Name, Count: r.Count}
		}
		return rows
	}
	return api.AdminTraffic{
		Since: t.Since, Visitors: t.Visitors, Members: t.Members, Guests: t.Guests,
		Online: t.Online, OnlineMembers: t.OnlineMembers, OnlineGuests: t.OnlineGuests,
		AverageSeconds: t.AverageSeconds, Desktop: t.Desktop, Smartphone: t.Smartphone, Tablet: t.Tablet,
		Search: t.Search, Direct: t.Direct, Social: t.Social, Referral: t.Referral,
		Domains: ranks(t.Domains), Campaigns: ranks(t.Campaigns),
	}
}

func dashboardAudience(a admin.Audience) api.AdminAudience {
	posts := make([]api.AdminPopularPost, len(a.TopPosts))
	for i, p := range a.TopPosts {
		posts[i] = api.AdminPopularPost{ID: int(p.ID), Title: p.Title, Comments: int(p.Comments), Views: int(p.Views), Reactions: int(p.Reactions), Favorites: int(p.Favorites)}
	}
	return api.AdminAudience{
		Since: a.Since, Dau: a.DAU, Wau: a.WAU, Mau: a.MAU, Readers: a.Readers, Writers: a.Writers,
		Reactors: a.Reactors, PostAuthors: a.PostAuthors, CommentAuthors: a.CommentAuthors, Converted: a.Converted,
		Eligible1: a.Eligible1, Returned1: a.Returned1, Eligible7: a.Eligible7, Returned7: a.Returned7,
		Eligible30: a.Eligible30, Returned30: a.Returned30, UnderMonth: a.UnderMonth,
		UnderYear: a.UnderYear, OverYear: a.OverYear, TopPosts: posts,
	}
}

func dashboardServerPoint(p admin.ServerPoint) api.AdminServerPoint {
	out := api.AdminServerPoint{
		Requests: p.Requests, Errors: p.Errors, P95Ms: p.P95MS, Samples: p.Samples, Expected: p.Expected,
		PeakMemoryBytes: p.PeakMemoryBytes, PeakConnections: p.PeakConnections,
	}
	if p.CPUPercent != nil {
		out.CpuPercent.SetTo(*p.CPUPercent)
	}
	if p.PeakCPUPercent != nil {
		out.PeakCpuPercent.SetTo(*p.PeakCPUPercent)
	}
	return out
}

func dashboardServer(s admin.ServerStats) api.AdminServerStats {
	out := api.AdminServerStats{
		DatabaseBytes: s.DatabaseBytes, MemoryBytes: s.MemoryBytes, MemoryTotalBytes: s.MemoryTotalBytes,
		ProcessOnly: s.ProcessOnly, Connections: s.Connections, MaxConnections: s.MaxConnections, DbLatencyMs: s.DBLatencyMS,
		Current: dashboardServerPoint(s.Current), Previous: dashboardServerPoint(s.Previous),
		Series: make([]api.AdminServerPoint, len(s.Series)), Comparison: make([]api.AdminServerPoint, len(s.Comparison)),
	}
	if s.Since != nil {
		out.Since.SetTo(*s.Since)
	}
	if s.LastSeen != nil {
		out.LastSeen.SetTo(*s.LastSeen)
	}
	if s.CPUPercent != nil {
		out.CpuPercent.SetTo(*s.CPUPercent)
	}
	for i, r := range s.Series {
		out.Series[i] = dashboardServerPoint(r)
	}
	for i, r := range s.Comparison {
		out.Comparison[i] = dashboardServerPoint(r)
	}
	return out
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
