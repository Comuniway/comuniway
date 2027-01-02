// SPDX-License-Identifier: MIT

package handler

import (
	"context"
	"encoding/json"
	"strconv"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/repository/admin"
	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
)

func policyResponse(p admin.Policy) *api.AdminPolicy {
	out := &api.AdminPolicy{Version: int(p.Version), Mode: "observe", Phrases: p.Phrases, BlockedDomains: p.BlockedDomains, TrustedDomains: p.TrustedDomains}
	for _, r := range p.Rules {
		out.Rules = append(out.Rules, api.AdminRule{Code: api.AdminRuleCode(r.Code), Enabled: r.Enabled, Threshold: r.Threshold, Action: api.AdminForecast(r.Action)})
	}
	return out
}

func (h *OgenHandler) AdminPolicyGet(ctx context.Context) (api.AdminPolicyGetRes, error) {
	p, err := h.admin.Policy(ctx, adminSession(ctx))
	if err != nil {
		return nil, err
	}
	return policyResponse(p), nil
}
func (h *OgenHandler) AdminPolicySave(ctx context.Context, req *api.AdminPolicy) (api.AdminPolicySaveRes, error) {
	if req.Mode != "observe" {
		return nil, admin.ErrInvalid
	}
	p := admin.Policy{Version: int32(req.Version), Phrases: req.Phrases, BlockedDomains: req.BlockedDomains, TrustedDomains: req.TrustedDomains}
	for _, r := range req.Rules {
		p.Rules = append(p.Rules, admin.Rule{Code: string(r.Code), Enabled: r.Enabled, Threshold: r.Threshold, Action: string(r.Action)})
	}
	if err := h.admin.SavePolicy(ctx, adminSession(ctx), p); err != nil {
		return nil, err
	}
	p.Version++
	return policyResponse(p), nil
}

func itemRefs(item *api.AdminItem, postID, batchID int32) {
	if postID > 0 {
		item.PostId.SetTo(int(postID))
	}
	if batchID > 0 {
		item.BatchId.SetTo(int(batchID))
	}
}

func (h *OgenHandler) AdminSignalsList(ctx context.Context, p api.AdminSignalsListParams) (api.AdminSignalsListRes, error) {
	size := p.Limit.Or(20)
	rows, total, err := h.admin.Signals(ctx, adminSession(ctx), db.AdminSignalsParams{
		SourceID: int32(p.SourceId.Value),
		Status:   string(p.Status), Kind: string(p.Kind.Value), Rule: string(p.Rule.Value), PageSize: int32(size), PageOffset: int32((p.Page.Or(1) - 1) * size),
	})
	if err != nil {
		return nil, err
	}
	res := &api.AdminSignalPage{Total: total, Items: make([]api.AdminSignal, len(rows))}
	for i, r := range rows {
		item := api.AdminItem{Kind: api.AdminItemKind(r.Kind), ID: int(r.SubjectID), AuthorId: int(r.AuthorID), Author: r.Author,
			Revision: int(r.Revision), Title: r.Title, Excerpt: r.Excerpt, CreatedAt: r.CreatedAt.Time,
			Hidden: r.Hidden, ParentHidden: r.ParentHidden, Available: r.Available}
		itemRefs(&item, r.PostID, r.BatchID)
		signal := api.AdminSignal{ID: int(r.ID), Item: item, Status: api.AdminSignalStatus(r.Status), PolicyVersion: int(r.PolicyVersion), DetectedAt: r.DetectedAt.Time}
		if err = json.Unmarshal(r.Matches, &signal.Matches); err != nil {
			return nil, err
		}
		if r.ReviewedAt.Valid {
			signal.Review.SetTo(api.AdminAudit{Actor: r.Reviewer.String, Note: r.Note.String, At: r.ReviewedAt.Time})
		}
		res.Items[i] = signal
	}
	return res, nil
}

func (h *OgenHandler) AdminSignalReview(ctx context.Context, req *api.AdminVerdict, p api.AdminSignalReviewParams) (api.AdminSignalReviewRes, error) {
	if err := h.admin.Review(ctx, adminSession(ctx), p.SignalId, string(req.Status), req.Note); err != nil {
		return nil, err
	}
	return &api.AdminSignalReviewNoContent{}, nil
}

func (h *OgenHandler) AdminStatsGet(ctx context.Context, p api.AdminStatsGetParams) (api.AdminStatsGetRes, error) {
	stats, err := h.admin.Stats(ctx, adminSession(ctx), string(p.Period))
	if err != nil {
		return nil, err
	}
	c := stats.Counts
	res := &api.AdminStats{Since: stats.Since, Reports: int(c.Reports), Bans: int(c.Bans), Mutes: int(c.Mutes), Warnings: int(c.Warnings),
		Hidden: int(c.Hidden), Restored: int(c.Restored), Signals: int(c.Signals), Matches: int(c.Matches), Confirmed: int(c.Confirmed),
		FalsePositives: int(c.FalsePositives), Pending: int(c.Pending), Rules: make([]api.AdminRuleStats, len(stats.Rules))}
	a := stats.Appeals
	res.Appeals.SetTo(api.AppealStats{Submitted: int(a.Submitted), Reviewed: int(a.Reviewed), Approved: int(a.Approved),
		ReviewedSanctions: int(a.ReviewedSanctions), ReversedSanctions: int(a.ReversedSanctions), AverageSeconds: int(a.AverageSeconds), RepeatViolations: int(a.RepeatViolations)})
	for i, r := range stats.Rules {
		res.Rules[i] = api.AdminRuleStats{Code: api.AdminRuleCode(r.Code), Matches: int(r.Matches), FalsePositives: int(r.FalsePositives)}
	}
	return res, nil
}

func moderationItems(rows []db.AdminModerationItemsRow) []api.AdminItem {
	result := make([]api.AdminItem, len(rows))
	for i, r := range rows {
		item := api.AdminItem{Kind: api.AdminItemKind(r.Kind), ID: int(r.ID), Revision: int(r.Revision), AuthorId: int(r.AuthorID), Author: r.Author,
			Title: r.Title, Excerpt: r.Excerpt, CreatedAt: r.CreatedAt.Time, Hidden: r.HiddenID != 0, ParentHidden: r.ParentHidden, Available: true}
		itemRefs(&item, r.PostID, r.BatchID)
		item.Reports.SetTo(len(r.Pending))
		item.Comments.SetTo(int(r.Replies))
		result[i] = item
	}
	return result
}

func (h *OgenHandler) AdminItemsList(ctx context.Context, p api.AdminItemsListParams) (api.AdminItemsListRes, error) {
	size := p.Limit.Or(20)
	rows, total, err := h.admin.Items(ctx, adminSession(ctx), db.AdminModerationItemsParams{
		Action: string(p.Action), Kind: string(p.Kind.Value), Search: p.Q.Value, Hours: int32(p.Hours.Value),
		AuthorID: int32(p.AuthorId.Value), BatchID: int32(p.BatchId.Value), PageSize: int32(size), PageOffset: int32((p.Page.Or(1) - 1) * size),
	})
	if err != nil {
		return nil, err
	}
	return &api.AdminItemPage{Total: total, Items: moderationItems(rows)}, nil
}

func (h *OgenHandler) AdminBatchPreview(ctx context.Context, req *api.AdminSelection) (api.AdminBatchPreviewRes, error) {
	in := admin.Selection{Action: string(req.Action), AuthorID: int32(req.AuthorId.Value), Hours: int32(req.Hours.Value),
		BatchID: int32(req.BatchId.Value), SignalID: int32(req.SignalId.Value)}
	for _, t := range req.Targets {
		in.Targets = append(in.Targets, admin.Target{Kind: string(t.Kind), ID: int32(t.ID), Revision: int32(t.Revision)})
	}
	out, err := h.admin.Preview(ctx, adminSession(ctx), in)
	if err != nil {
		return nil, err
	}
	res := &api.AdminPreview{Token: out.Token, ExpiresAt: out.ExpiresAt, Action: api.AdminPreviewAction(req.Action), Items: moderationItems(out.Items)}
	if out.BanAuthorID > 0 {
		res.BanAuthorId.SetTo(int(out.BanAuthorID))
	}
	return res, nil
}

func (h *OgenHandler) AdminBatchApply(ctx context.Context, req *api.AdminConfirmation) (api.AdminBatchApplyRes, error) {
	if req.Password.Set {
		if err := h.reauth.Take(strconv.Itoa(adminSession(ctx).UserID)); err != nil {
			return nil, err
		}
	}
	id, count, err := h.admin.Apply(ctx, adminSession(ctx), req.Token, req.Note, req.PublicReason.Value, accountSanction(req.Sanction), req.Password.Value)
	if err != nil {
		return nil, err
	}
	return &api.AdminBatchResult{BatchId: int(id), Count: count}, nil
}
