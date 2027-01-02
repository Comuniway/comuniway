// SPDX-License-Identifier: MIT

package handler

import (
	"context"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
)

func (h *OgenHandler) AdminAlertsList(ctx context.Context, p api.AdminAlertsListParams) (api.AdminAlertsListRes, error) {
	page, err := h.admin.Alerts(ctx, adminSession(ctx), p.Page.Or(1), p.Limit.Or(20))
	if err != nil {
		return nil, err
	}
	cfg := page.Settings
	out := &api.AdminAlertPage{Total: page.Total, Unread: page.Unread, Items: make([]api.AdminAlert, len(page.Items)),
		Settings: api.AdminAlertSettings{Revision: int(cfg.Revision), Urgent: cfg.Urgent, Appeal: cfg.Appeal, Assignment: cfg.Assignment, Overdue: cfg.Overdue, Spike: cfg.Spike, Disk: cfg.Disk}}
	for i, r := range page.Items {
		out.Items[i] = api.AdminAlert{Kind: api.AdminAlertKind(r.Kind), Receipt: api.AdminAlertReceipt{Key: r.AlertKey, Version: r.Version}, Title: r.Label, At: r.AtTime.Time, Count: int(r.ItemCount), Read: r.Seen}
		if r.CaseKey != "" {
			out.Items[i].CaseKey.SetTo(r.CaseKey)
		}
	}
	return out, nil
}

func (h *OgenHandler) AdminAlertRead(ctx context.Context, req *api.AdminAlertReceipt) (api.AdminAlertReadRes, error) {
	if err := h.admin.ReadAlert(ctx, adminSession(ctx), req.Key, req.Version); err != nil {
		return nil, err
	}
	return &api.AdminAlertReadNoContent{}, nil
}

func (h *OgenHandler) AdminAlertsConfigure(ctx context.Context, req *api.AdminAlertSettings) (api.AdminAlertsConfigureRes, error) {
	err := h.admin.ConfigureAlerts(ctx, adminSession(ctx), db.AdminAlertSetting{Revision: int32(req.Revision), Urgent: req.Urgent, Appeal: req.Appeal, Assignment: req.Assignment, Overdue: req.Overdue, Spike: req.Spike, Disk: req.Disk})
	if err != nil {
		return nil, err
	}
	return &api.AdminAlertsConfigureNoContent{}, nil
}
