// SPDX-License-Identifier: MIT

package handler

import (
	"context"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/lib/buildinfo"
	"github.com/comuniway/comuniway/backend/internal/repository/admin"
)

func schemaResponse(state admin.SchemaState) api.AdminSchemaState {
	out := api.AdminSchemaState{Expected: state.Expected}
	if state.Applied != nil {
		out.Applied.SetTo(*state.Applied)
		out.Dirty.SetTo(state.Dirty)
	}
	return out
}

func backupResponse(b admin.BackupCheck) api.AdminBackupCheck {
	out := api.AdminBackupCheck{StartedAt: b.StartedAt, State: api.AdminBackupCheckState(b.State), DbBytes: b.DBBytes, MediaBytes: b.MediaBytes, Files: b.Files}
	if b.CompletedAt != nil {
		out.CompletedAt.SetTo(*b.CompletedAt)
	}
	if b.CheckedAt != nil {
		out.CheckedAt.SetTo(*b.CheckedAt)
	}
	if b.Restored != nil {
		out.Restored.SetTo(*b.Restored)
	}
	return out
}

func (h *OgenHandler) AdminOperationsGet(ctx context.Context) (api.AdminOperationsGetRes, error) {
	stats, err := h.admin.Operations(ctx, adminSession(ctx))
	if err != nil {
		return nil, err
	}
	out := &api.AdminOperations{
		At: stats.At, Environment: api.AdminOperationsEnvironmentLocal, DbLatencyMs: stats.DBLatencyMS,
		Core: schemaResponse(stats.Core), Admin: schemaResponse(stats.Admin),
		HistoryAvailable: stats.HistoryAvailable,
		Releases:         make([]api.AdminReleaseRecord, len(stats.Releases)),
		Backups:          make([]api.AdminBackupCheck, len(stats.Backups)),
		Incidents:        make([]api.AdminMonitorIncident, len(stats.Incidents)),
		Tables:           make([]api.AdminTableUsage, len(stats.Tables)),
	}
	if h.devServer {
		out.Environment = api.AdminOperationsEnvironmentDev
	}
	if revision := buildinfo.Revision(); revision != "" {
		out.Revision.SetTo(revision)
	}
	for i, r := range stats.Releases {
		out.Releases[i] = api.AdminReleaseRecord{StartedAt: r.StartedAt, Revision: r.Revision, Core: r.Core, Admin: r.Admin, Protection: api.NewOptInt(r.Protection)}
	}
	if stats.LastBackup != nil {
		out.LastBackup.SetTo(backupResponse(*stats.LastBackup))
	}
	for i, b := range stats.Backups {
		out.Backups[i] = backupResponse(b)
	}
	for i, v := range stats.Incidents {
		entry := api.AdminMonitorIncident{Kind: api.AdminMonitorIncidentKind(v.Kind), StartedAt: v.StartedAt}
		if v.ResolvedAt != nil {
			entry.ResolvedAt.SetTo(*v.ResolvedAt)
		}
		out.Incidents[i] = entry
	}
	if stats.TablesAt != nil {
		out.TablesAt.SetTo(*stats.TablesAt)
	}
	for i, v := range stats.Tables {
		table := api.AdminTableUsage{Name: v.Name, Bytes: v.Bytes}
		if v.WeekBytes != nil {
			table.WeekBytes.SetTo(*v.WeekBytes)
		}
		if v.MonthBytes != nil {
			table.MonthBytes.SetTo(*v.MonthBytes)
		}
		out.Tables[i] = table
	}
	return out, nil
}
