// SPDX-License-Identifier: MIT

package e2e

import (
	"fmt"
	"net/http"
	"testing"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/gavv/httpexpect/v2"
	"github.com/stretchr/testify/require"
)

const (
	siteDocAdmin    = "/api/admin/site/documents"
	siteDocAdminOne = siteDocAdmin + "/{id}"
	siteDocPage     = "/api/site/documents/{key}"
	siteHelpAdmin   = "/api/admin/site/help/categories"
	siteHelpList    = "/api/site/help"
	siteHelpOne     = siteHelpList + "/{id}"
	siteHelpSuggest = siteHelpList + "/suggest"
	siteHelpVote    = siteHelpOne + "/vote"
)

func docAdminList(c *httpexpect.Expect) api.SiteDocuments {
	var result api.SiteDocuments
	c.GET(siteDocAdmin).Expect().Status(200).JSON().Object().Decode(&result)
	return result
}

func docAdminPage(t *testing.T, c *httpexpect.Expect, key string) api.SiteDocument {
	t.Helper()
	for _, d := range docAdminList(c).Items {
		if string(d.Key) == key {
			return d
		}
	}
	t.Fatalf("missing page %s", key)
	return api.SiteDocument{}
}

func docAdminChange(c *httpexpect.Expect, in map[string]any) api.SiteDocumentDetail {
	var result api.SiteDocumentDetail
	c.POST(siteDocAdmin).WithJSON(in).Expect().Status(200).JSON().Object().Decode(&result)
	return result
}

func docAdminPublish(d api.SiteDocument, password string) map[string]any {
	return map[string]any{"action": "publish", "id": d.ID, "revision": d.Revision, "versionId": d.DraftVersionId.Value, "password": password}
}

func TestSiteDocumentsAccessAndVersions(t *testing.T) {
	owner, _, a := administrator(t)
	_, member := memberSession(t)
	_, agent := supportAgent(t, owner.ID)
	guest := expectCreate(t, globalConfig.URL)
	for _, key := range []string{"rules", "agreement", "privacy", "about"} {
		require.Positive(t, docAdminPage(t, a, key).ID)
	}
	d := docAdminPage(t, a, "about")
	draft := map[string]any{"action": "save", "id": d.ID, "revision": d.Revision, "title": "О проекте", "body": "Наша история"}
	guest.GET(siteDocAdmin).Expect().Status(401)
	for _, c := range []*httpexpect.Expect{member, agent} {
		c.GET(siteDocAdmin).Expect().Status(403)
		c.GET(siteDocAdminOne, d.ID).Expect().Status(403)
		c.POST(siteDocAdmin).WithJSON(draft).Expect().Status(403)
	}
	first := docAdminChange(a, draft)
	guest.GET(siteDocPage, "about").Expect().Status(404)
	a.POST(siteDocAdmin).WithJSON(draft).Expect().Status(409)
	a.POST(siteDocAdmin).WithJSON(docAdminPublish(first.Document, "ошибка")).Expect().Status(403)
	published := docAdminChange(a, docAdminPublish(first.Document, owner.Password))
	require.True(t, published.Document.Published)
	require.False(t, published.Document.DraftVersionId.Set)
	public := guest.GET(siteDocPage, "about").Expect().Status(200).JSON().Object()
	public.Value("body").IsEqual("Наша история")
	public.NotContainsKey("author")
	draft["revision"] = published.Document.Revision
	draft["body"] = "Внутреннее обсуждение"
	newer := docAdminChange(a, draft)
	guest.GET(siteDocPage, "about").Expect().Status(200).JSON().Object().Value("body").IsEqual("Наша история")
	restore := map[string]any{"action": "restore", "id": d.ID, "revision": newer.Document.Revision, "versionId": first.Versions[0].ID}
	restored := docAdminChange(a, restore)
	require.Len(t, restored.Versions, 3)
	require.Equal(t, "Наша история", restored.Versions[0].Body)
	require.NotEqual(t, first.Versions[0].ID, restored.Document.DraftVersionId.Value)
	require.Equal(t, first.Versions[0].ID, restored.Document.PublishedVersionId.Value)
	withdrawn := docAdminChange(a, map[string]any{"action": "unpublish", "id": d.ID, "revision": restored.Document.Revision,
		"versionId": restored.Document.PublishedVersionId.Value, "password": owner.Password})
	require.False(t, withdrawn.Document.Published)
	require.Equal(t, restored.Document.DraftVersionId, withdrawn.Document.DraftVersionId)
	guest.GET(siteDocPage, "about").Expect().Status(404)
	var count int
	require.NoError(t, accountDB(t).QueryRow(t.Context(), `SELECT count(*) FROM site_audit
   WHERE actor_id=$1 AND entity_id=$2 AND action='site_document'`, owner.ID, d.ID).Scan(&count))
	require.Equal(t, 5, count)
}

func TestSiteDocumentsConcurrentDrafts(t *testing.T) {
	_, cookie, a := administrator(t)
	d := docAdminPage(t, a, "rules")
	body := fmt.Sprintf(`{"action":"save","id":%d,"revision":%d,"title":"Правила","body":"Один текст"}`, d.ID, d.Revision)
	require.ElementsMatch(t, []int{200, 409}, concurrentRequests(t, []*http.Request{
		adminRequest(t, cookie, "POST", siteDocAdmin, body), adminRequest(t, cookie, "POST", siteDocAdmin, body),
	}))
	var got api.SiteDocumentDetail
	a.GET(siteDocAdminOne, d.ID).Expect().Status(200).JSON().Object().Decode(&got)
	other := docAdminPage(t, a, "agreement")
	a.POST(siteDocAdmin).WithJSON(map[string]any{"action": "restore", "id": other.ID,
		"revision": other.Revision, "versionId": got.Document.DraftVersionId.Value}).Expect().Status(409)
}

func TestSiteHelpSearchAndVotes(t *testing.T) {
	owner, _, a := administrator(t)
	_, member := memberSession(t)
	guest := expectCreate(t, globalConfig.URL)
	category := map[string]any{"id": 0, "revision": 0, "name": "Подсказки " + owner.Name, "remove": false}
	a.POST(siteHelpAdmin).WithJSON(category).Expect().Status(204)
	a.POST(siteHelpAdmin).WithJSON(category).Expect().Status(409)
	var cat api.SiteHelpCategory
	for _, c := range docAdminList(a).Categories {
		if c.Name == category["name"] {
			cat = c
		}
	}
	require.Positive(t, cat.ID)
	create := map[string]any{"id": 0, "revision": 0, "action": "save", "title": "Как поменять аватар",
		"categoryId": cat.ID, "body": "Загрузите фотографию в настройках профиля."}
	draft := docAdminChange(a, create).Document
	guest.GET(siteHelpOne, draft.ID).Expect().Status(404)
	guest.GET(siteHelpList).WithQuery("categoryId", cat.ID).Expect().Status(200).JSON().Object().Value("total").Number().IsEqual(0)
	published := docAdminChange(a, docAdminPublish(draft, owner.Password)).Document
	category["id"], category["revision"], category["remove"] = cat.ID, cat.Revision, true
	a.POST(siteHelpAdmin).WithJSON(category).Expect().Status(409)
	guest.GET(siteHelpList).WithQuery("q", "фотографию").WithQuery("categoryId", cat.ID).Expect().
		Status(200).JSON().Object().Value("total").Number().IsEqual(1)
	guest.POST(siteHelpSuggest).WithJSON(map[string]string{"text": "Мне нужно поменять аватар и загрузить фотографию"}).
		Expect().Status(200).JSON().Object().Value("items").Array().Value(0).Object().Value("id").Number().IsEqual(draft.ID)
	vote := map[string]any{"versionId": published.PublishedVersionId.Value, "helpful": true}
	guest.PUT(siteHelpVote, draft.ID).WithJSON(vote).Expect().Status(401)
	member.PUT(siteHelpVote, draft.ID).WithJSON(vote).Expect().Status(204)
	vote["helpful"] = false
	member.PUT(siteHelpVote, draft.ID).WithJSON(vote).Expect().Status(204)
	create["id"], create["revision"], create["body"] = draft.ID, published.Revision, "Секретный черновик"
	next := docAdminChange(a, create).Document
	require.Zero(t, next.Helpful)
	require.Equal(t, 1, next.Unhelpful)
	guest.GET(siteHelpOne, draft.ID).Expect().Status(200).Body().NotContains("Секретный")
	guest.GET(siteHelpList).WithQuery("q", "Секретный").WithQuery("categoryId", cat.ID).Expect().Status(200).
		JSON().Object().Value("total").Number().IsEqual(0)
	revised := docAdminChange(a, docAdminPublish(next, owner.Password)).Document
	require.Zero(t, revised.Unhelpful)
	member.PUT(siteHelpVote, draft.ID).WithJSON(vote).Expect().Status(409)
}

func TestSiteHelpSupportPrivacy(t *testing.T) {
	owner, _, a := administrator(t)
	accused, _, _ := administrator(t)
	requester, c := memberSession(t)
	guest := expectCreate(t, globalConfig.URL)
	ticket := newHelpTicket(c, "technical", "")
	complaint := newHelpTicket(c, "staff", accused.Name)
	create := map[string]any{"id": 0, "revision": 0, "action": "save", "sourceTicketId": ticket,
		"categoryId": docAdminList(a).Categories[0].ID, "title": "Привязка аккаунта", "body": "Общие рекомендации"}
	a.POST(siteDocAdmin).WithJSON(create).Expect().Status(409)
	for _, id := range []int{ticket, complaint} {
		a.POST(helpDeskTicket, id).WithJSON(map[string]any{"action": "status", "status": "resolved", "revision": 1}).Expect().Status(204)
	}
	create["sourceTicketId"] = complaint
	a.POST(siteDocAdmin).WithJSON(create).Expect().Status(409)
	create["sourceTicketId"] = ticket
	for _, private := range []string{requester.Email, "Автор @" + requester.Name, "Нужна помощь с обращением"} {
		create["body"] = private
		a.POST(siteDocAdmin).WithJSON(create).Expect().Status(400)
	}
	create["body"] = "Общие рекомендации"
	d := docAdminChange(a, create).Document
	require.True(t, d.FromSupport)
	publish := docAdminPublish(d, owner.Password)
	a.POST(siteDocAdmin).WithJSON(publish).Expect().Status(400)
	guest.GET(siteHelpOne, d.ID).Expect().Status(404)
	publish["privacyChecked"] = true
	c.POST(helpTicket, ticket).WithJSON(map[string]any{"action": "reopen", "revision": 2, "body": "Дополнение"}).Expect().Status(204)
	a.POST(siteDocAdmin).WithJSON(publish).Expect().Status(409)
	a.POST(helpDeskTicket, ticket).WithJSON(map[string]any{"action": "status", "status": "resolved", "revision": 3}).Expect().Status(204)
	docAdminChange(a, publish)
	raw := guest.GET(siteHelpOne, d.ID).Expect().Status(200).Body().Raw()
	for _, private := range []string{requester.Name, requester.Email, owner.Name, "Нужна помощь с обращением", "sourceTicketId", "fromSupport", "Дополнение"} {
		require.NotContains(t, raw, private)
	}
}
