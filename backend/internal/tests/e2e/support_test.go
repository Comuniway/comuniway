// SPDX-License-Identifier: MIT

package e2e

import (
	"fmt"
	"slices"
	"testing"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/gavv/httpexpect/v2"
	"github.com/stretchr/testify/require"
)

const (
	helpPath       = "/api/support"
	helpTicket     = helpPath + "/{id}"
	helpDesk       = "/api/admin/support"
	helpDeskTicket = helpDesk + "/{id}"
)

func newHelpTicket(c *httpexpect.Expect, category, target string) int {
	body := map[string]any{"category": category, "subject": "Проверка поддержки", "body": "Нужна помощь с обращением"}
	if target != "" {
		body["target"] = target
	}
	var result api.SupportCreated
	c.POST(helpPath).WithJSON(body).Expect().Status(201).JSON().Object().Decode(&result)
	return result.ID
}

func getHelpTicket(c *httpexpect.Expect, path string, id int) api.SupportThread {
	var thread api.SupportThread
	res := c.GET(path, id).Expect().Status(200)
	res.Header("Cache-Control").Contains("no-store")
	res.JSON().Object().Decode(&thread)
	return thread
}

func supportAgent(t *testing.T, owner int) (ForumUser, *httpexpect.Expect) {
	t.Helper()
	person, c := protectedStaffSession(t)
	_, err := accountDB(t).Exec(t.Context(), `INSERT INTO admin_staff_grants(user_id,role_id,granted_by)
    SELECT $1,id,$2 FROM admin_staff_roles WHERE preset AND 'supportTechnical'=ANY(permissions)`, person.ID, owner)
	require.NoError(t, err)
	return person, c
}

func TestSupportIndependentReviewer(t *testing.T) {
	accused, _, _ := administrator(t)
	_, c := memberSession(t)
	var other bool
	require.NoError(t, accountDB(t).QueryRow(t.Context(), `SELECT EXISTS(SELECT 1 FROM users
	 WHERE role='superAdmin' AND id<>$1)`, accused.ID).Scan(&other))
	body := map[string]any{"category": "staff", "subject": "Жалоба на сотрудника", "body": "На рассмотрение", "target": accused.Name}
	if !other {
		c.POST(helpPath).WithJSON(body).Expect().Status(403).JSON().Object().Value("message").IsEqual("admin_independent_review")
		c.GET(helpPath).Expect().Status(200).JSON().Object().Value("total").Number().IsEqual(0)
		administrator(t)
	}
	c.POST(helpPath).WithJSON(body).Expect().Status(201)
}

func TestSupportPrivacy(t *testing.T) {
	owner, _, a := administrator(t)
	user, c := memberSession(t)
	_, other := memberSession(t)
	guest := expectCreate(t, globalConfig.URL)
	guest.GET(helpPath).Expect().Status(401)
	guest.GET(helpDesk).Expect().Status(401)
	c.GET(helpDesk).Expect().Status(403)
	c.POST(helpPath).WithJSON(map[string]string{"category": "staff", "subject": "Жалоба", "body": "Сообщение"}).Expect().Status(400)
	c.POST(helpPath).WithHeader("Origin", "https://untrusted.invalid").WithJSON(map[string]string{"category": "idea", "subject": "Поддержка", "body": "Идея"}).Expect().Status(403)
	id := newHelpTicket(c, "technical", "")
	other.GET(helpTicket, id).Expect().Status(403)
	other.POST(helpTicket, id).WithJSON(map[string]any{"action": "reply", "revision": 1, "body": "Чужой ответ"}).Expect().Status(403)
	a.GET(helpTicket, id).Expect().Status(403)
	c.POST(helpTicket, id).WithJSON(map[string]any{"action": "note", "revision": 1, "body": "Проверка прав"}).Expect().Status(403)
	subject := getHelpTicket(c, helpTicket, id)
	require.Equal(t, user.ID, subject.Ticket.RequesterId)
	require.Equal(t, 1, subject.Ticket.Revision)
	a.POST(helpDeskTicket, id).WithJSON(map[string]any{"action": "note", "revision": 1, "body": "Закрытая заметка"}).Expect().Status(204)
	require.Equal(t, subject, getHelpTicket(c, helpTicket, id))
	private := getHelpTicket(a, helpDeskTicket, id)
	require.Len(t, private.Messages, 2)
	require.True(t, private.Messages[1].Private)
	require.Equal(t, owner.Name, private.Messages[1].Author)
	require.Len(t, private.Events, 2)
	a.POST(helpDeskTicket, id).WithJSON(map[string]any{"action": "reply", "revision": 1, "body": "Старый ответ"}).Expect().Status(409)
	a.POST(helpDeskTicket, id).WithJSON(map[string]any{"action": "reply", "revision": 2, "body": "Ответ поддержки"}).Expect().Status(204)
	reply := getHelpTicket(c, helpTicket, id)
	require.Len(t, reply.Messages, 2)
	require.True(t, reply.Messages[1].Staff)
	require.Equal(t, "Ответ поддержки", reply.Messages[1].Body)
	require.Empty(t, reply.Events)
	require.Empty(t, reply.Reviewers)
	require.Equal(t, 2, reply.Ticket.Revision)
	require.Equal(t, "waiting", string(reply.Ticket.Status))
	var notices int
	require.NoError(t, accountDB(t).QueryRow(t.Context(), `SELECT count(*) FROM moderation_notices
     WHERE user_id=$1 AND kind='support_update'`, user.ID).Scan(&notices))
	require.Equal(t, 1, notices)
	c.POST(helpTicket, id).WithJSON(map[string]any{"action": "reply", "revision": 2, "body": "Ещё вопрос"}).Expect().Status(204)
	require.Equal(t, "working", string(getHelpTicket(a, helpDeskTicket, id).Ticket.Status))
}

func TestSupportEscalationAndAssignments(t *testing.T) {
	chief, _, a := administrator(t)
	agent, b := supportAgent(t, chief.ID)
	_, c := memberSession(t)
	id := newHelpTicket(c, "account", "")
	b.GET(helpDesk).WithQuery("q", fmt.Sprintf("#%d", id)).WithQuery("status", "new").WithQuery("category", "account").
		Expect().Status(200).JSON().Object().Value("total").Number().IsEqual(1)
	b.POST(helpDeskTicket, id).WithJSON(map[string]any{"action": "assign", "revision": 1, "assigneeId": agent.ID}).Expect().Status(204)
	b.POST(helpDeskTicket, id).WithJSON(map[string]any{"action": "priority", "revision": 2, "priority": "urgent"}).Expect().Status(204)
	assigned := getHelpTicket(b, helpDeskTicket, id)
	require.Equal(t, agent.ID, assigned.Ticket.AssigneeId.Value)
	require.Equal(t, "urgent", string(assigned.Ticket.Priority))
	require.False(t, getHelpTicket(c, helpTicket, id).Ticket.AssigneeId.Set)
	_, err := accountDB(t).Exec(t.Context(), `UPDATE support_tickets SET due_at=now()-interval '1 minute' WHERE id=$1`, id)
	require.NoError(t, err)
	b.GET(helpDesk).WithQuery("assigneeId", -1).WithQuery("overdue", true).WithQuery("priority", "urgent").
		Expect().Status(200).JSON().Object().Value("total").Number().IsEqual(1)
	b.POST(helpDeskTicket, id).WithJSON(map[string]any{"action": "escalate", "revision": 3, "body": "Передано руководителю"}).Expect().Status(204)
	b.GET(helpDeskTicket, id).Expect().Status(403)
	b.POST(helpDeskTicket, id).WithJSON(map[string]any{"action": "reply", "revision": 4, "body": "Недоступно"}).Expect().Status(403)
	escalated := getHelpTicket(a, helpDeskTicket, id)
	require.True(t, escalated.Ticket.Escalated)
	require.False(t, escalated.Ticket.AssigneeId.Set)
	a.POST(helpDeskTicket, id).WithJSON(map[string]any{"action": "assign", "revision": 4, "assigneeId": agent.ID}).Expect().Status(403)
	own := newHelpTicket(b, "technical", "")
	b.GET(helpDeskTicket, own).Expect().Status(403)
	_, err = accountDB(t).Exec(t.Context(), "UPDATE admin_staff_grants SET suspended=true WHERE user_id=$1", agent.ID)
	require.NoError(t, err)
	b.GET(helpDesk).Expect().Status(403)
}

func TestSupportStaffComplaint(t *testing.T) {
	chief, _, a := administrator(t)
	accused, _, b := administrator(t)
	_, staff := supportAgent(t, chief.ID)
	_, c := memberSession(t)
	id := newHelpTicket(c, "staff", accused.Name)
	for _, blocked := range []*httpexpect.Expect{staff, b} {
		blocked.GET(helpDeskTicket, id).Expect().Status(403)
		blocked.GET(helpDesk).WithQuery("q", fmt.Sprintf("№%d", id)).Expect().Status(200).JSON().Object().Value("total").Number().IsEqual(0)
		blocked.POST(helpDeskTicket, id).WithJSON(map[string]any{"action": "reply", "revision": 1, "body": "Скрытый ответ"}).Expect().Status(403)
	}
	thread := getHelpTicket(a, helpDeskTicket, id)
	require.Equal(t, accused.Name, thread.Ticket.Target.Value)
	require.False(t, slices.ContainsFunc(thread.Reviewers, func(r api.SupportReviewer) bool { return r.ID == accused.ID }))
	a.POST(helpDeskTicket, id).WithJSON(map[string]any{"action": "assign", "assigneeId": accused.ID, "revision": 1}).Expect().Status(403)
	a.POST(helpDeskTicket, id).WithJSON(map[string]any{"action": "reply", "body": "Принято", "revision": 1}).Expect().Status(204)
	var count int
	require.NoError(t, accountDB(t).QueryRow(t.Context(), `SELECT count(*) FROM moderation_notices
  WHERE user_id=$1 AND kind='support_staff' AND message LIKE $2`, accused.ID, fmt.Sprintf("Обращение №%d.%%", id)).Scan(&count))
	require.Zero(t, count)
}

func TestSupportResolutionRatingAndReopen(t *testing.T) {
	owner, _, a := administrator(t)
	_, c := memberSession(t)
	id := newHelpTicket(c, "idea", "")
	c.POST(helpTicket, id).WithJSON(map[string]any{"action": "rate", "rating": 5, "revision": 1}).Expect().Status(409)
	a.POST(helpDeskTicket, id).WithJSON(map[string]any{"action": "status", "status": "resolved", "revision": 1}).Expect().Status(204)
	c.POST(helpTicket, id).WithJSON(map[string]any{"action": "rate", "rating": 1, "revision": 2}).Expect().Status(204)
	c.POST(helpTicket, id).WithJSON(map[string]any{"action": "rate", "rating": 5, "revision": 3}).Expect().Status(409)
	require.Equal(t, 1, getHelpTicket(a, helpDeskTicket, id).Ticket.Rating.Value)
	var actor int
	require.NoError(t, accountDB(t).QueryRow(t.Context(), "SELECT resolved_by FROM support_tickets WHERE id=$1 AND rated_at IS NOT NULL", id).Scan(&actor))
	require.Equal(t, owner.ID, actor)
	a.POST(helpDeskTicket, id).WithJSON(map[string]any{"action": "status", "status": "working", "revision": 3}).Expect().Status(409)
	a.POST(helpDeskTicket, id).WithJSON(map[string]any{"action": "status", "status": "closed", "revision": 3}).Expect().Status(204)
	require.Equal(t, 1, getHelpTicket(a, helpDeskTicket, id).Ticket.Rating.Value)
	c.POST(helpTicket, id).WithJSON(map[string]any{"action": "reopen", "revision": 4, "body": "Новое уточнение"}).Expect().Status(204)
	reopened := getHelpTicket(c, helpTicket, id)
	require.Equal(t, "working", string(reopened.Ticket.Status))
	require.False(t, reopened.Ticket.Rating.Set)
	require.Equal(t, "Новое уточнение", reopened.Messages[1].Body)
}

func TestSupportCategoryAndRateLimits(t *testing.T) {
	owner, _, _ := administrator(t)
	user, c := memberSession(t)
	agent, b := protectedStaffSession(t)
	db := accountDB(t)
	_, err := db.Exec(t.Context(), `WITH r AS (
        INSERT INTO admin_staff_roles(name,rank,permissions)
        VALUES($1,1,ARRAY['supportTechnical']) RETURNING id)
        INSERT INTO admin_staff_grants(user_id,role_id,granted_by) SELECT $2,id,$3 FROM r`,
		"Техподдержка "+agent.Name, agent.ID, owner.ID)
	require.NoError(t, err)
	allowed := newHelpTicket(c, "technical", "")
	denied := newHelpTicket(c, "other", "")
	b.GET(helpDesk).WithQuery("q", user.Name).Expect().Status(200).JSON().Object().Value("total").Number().IsEqual(1)
	b.GET(helpDeskTicket, allowed).Expect().Status(200)
	b.GET(helpDeskTicket, denied).Expect().Status(403)
	b.POST(helpDeskTicket, denied).WithJSON(map[string]any{"action": "reply", "revision": 1, "body": "Ответ"}).Expect().Status(403)
	for range 3 {
		newHelpTicket(c, "idea", "")
	}
	c.POST(helpPath).WithJSON(map[string]string{"category": "idea", "subject": "Лимит", "body": "Повтор"}).Expect().Status(429)
	c.GET(helpPath).WithQuery("page", 2).WithQuery("limit", 3).Expect().Status(200).JSON().Object().Value("items").Array().Length().IsEqual(2)
}
