// SPDX-License-Identifier: MIT

package e2e

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestAdminModerationStats(t *testing.T) {
	_, _, a := administrator(t)
	author, writer := memberSession(t)
	defer archiveTestActivity(t, author.ID)
	_, first := memberSession(t)
	_, second := memberSession(t)
	post := taggedPost(writer, "default", "moderation-stats")
	report := map[string]string{"reason": "Проверьте материал"}
	position := overview(a).Pending + 1
	before := loadDashboard(a, "week").Moderation.Value

	// Two complaints, one investigation and one decision.
	first.PUT(reportPost, post).WithJSON(report).Expect().Status(204)
	second.PUT(reportPost, post).WithJSON(report).Expect().Status(204)
	item := nextReport(t, a, position)
	a.PUT(decide, item.ID).WithJSON(map[string]string{
		"action": "hide", "note": "Скрыть публикацию", "publicReason": "Правила раздела",
	}).Expect().Status(204)
	actions := personal(writer)
	require.Len(t, actions, 1)
	appeal := submitAppeal(writer, actions[0], "Прошу пересмотреть решение")
	dashboard := loadDashboard(a, "week")
	require.True(t, dashboard.Moderation.Set)
	active := dashboard.Moderation.Value
	require.Equal(t, before.Confirmed+1, active.Confirmed)
	require.Equal(t, before.Pending+1, active.Pending)
	require.NotEmpty(t, active.Moderators)
	require.LessOrEqual(t, len(active.Moderators), 3)
	require.NotEmpty(t, active.Moderators[0].Name)
	require.Positive(t, active.Moderators[0].Checks)
	for i := 1; i < len(active.Moderators); i++ {
		require.GreaterOrEqual(t, active.Moderators[i-1].Checks, active.Moderators[i].Checks)
	}

	// A second review remains a repeat even if the original decision
	// predates this window. The appeal was still submitted this week.
	reviewAppeal(a, appeal.ID, 1, "reverse", "Публикация возвращена", 204)
	db := accountDB(t)
	_, err := db.Exec(t.Context(), "UPDATE report_decisions SET decided_at=now()-interval '10 days' WHERE id=$1", item.ID)
	require.NoError(t, err)
	first.PUT(reportPost, post).WithJSON(report).Expect().Status(204)
	again := nextReport(t, a, position)
	a.PUT(decide, again.ID).WithJSON(map[string]string{"action": "dismiss", "note": "Нарушений нет"}).Expect().Status(204)

	dashboard = loadDashboard(a, "week")
	after := dashboard.Moderation.Value
	require.Equal(t, before.Confirmed, after.Confirmed)
	require.Equal(t, before.Dismissed, after.Dismissed)
	require.Equal(t, before.Repeated+1, after.Repeated)
	require.Equal(t, dashboard.Current.Decisions.Value, after.Confirmed+after.Dismissed+after.Repeated)
	require.Equal(t, before.Pending, after.Pending)
	require.Equal(t, before.Reversed+1, after.Reversed)
	_, err = db.Exec(t.Context(), "UPDATE appeals SET created_at=now()-interval '9 days' WHERE id=$1", appeal.ID)
	require.NoError(t, err)
	require.Equal(t, before.Reversed, loadDashboard(a, "week").Moderation.Value.Reversed)
}
