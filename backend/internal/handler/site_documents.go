// SPDX-License-Identifier: MIT

package handler

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/repository/admin"
)

func siteDocID(id int) (out api.OptInt) {
	if id > 0 {
		out.SetTo(id)
	}
	return
}

func siteDocSummary(d admin.SiteDocument) api.SiteDocument {
	return api.SiteDocument{ID: d.ID, Key: api.SiteDocumentKey(d.Key), Title: d.Title, CategoryId: siteDocID(d.CategoryID),
		Revision: d.Revision, Published: d.PublishedVersionID > 0, PublishedVersionId: siteDocID(d.PublishedVersionID),
		DraftVersionId: siteDocID(d.DraftVersionID), UpdatedAt: d.UpdatedAt, FromSupport: d.FromSupport,
		Helpful: d.Helpful, Unhelpful: d.Unhelpful}
}

func siteDocHistory(d admin.SiteDocumentDetail) *api.SiteDocumentDetail {
	out := &api.SiteDocumentDetail{Document: siteDocSummary(d.Document), Versions: make([]api.SiteDocVersion, len(d.Versions))}
	for i, v := range d.Versions {
		out.Versions[i] = api.SiteDocVersion{ID: v.ID, Title: v.Title, Body: v.Body, CategoryId: siteDocID(v.CategoryID),
			CreatedAt: v.CreatedAt, Author: v.Author}
	}
	return out
}

func siteHelpCategories(categories []admin.SiteHelpCategory) []api.SiteHelpCategory {
	out := make([]api.SiteHelpCategory, len(categories))
	for i, c := range categories {
		out[i] = api.SiteHelpCategory{ID: c.ID, Name: c.Name, Revision: c.Revision}
	}
	return out
}

func (h *OgenHandler) AdminSiteDocuments(ctx context.Context) (api.AdminSiteDocumentsRes, error) {
	rows, categories, err := h.admin.SiteDocuments(ctx, adminSession(ctx))
	if err != nil {
		return nil, err
	}
	out := &api.SiteDocuments{Items: make([]api.SiteDocument, len(rows)), Categories: siteHelpCategories(categories)}
	for i, d := range rows {
		out.Items[i] = siteDocSummary(d)
	}
	return out, nil
}

func (h *OgenHandler) AdminSiteDocumentGet(ctx context.Context, p api.AdminSiteDocumentGetParams) (api.AdminSiteDocumentGetRes, error) {
	row, err := h.admin.SiteDocumentHistory(ctx, adminSession(ctx), p.DocumentId)
	if err != nil {
		return nil, err
	}
	return siteDocHistory(row), nil
}

func (h *OgenHandler) AdminSiteDocumentSave(ctx context.Context, in *api.SiteDocumentChange) (api.AdminSiteDocumentSaveRes, error) {
	row, err := h.admin.ChangeDocument(ctx, adminSession(ctx), admin.SiteDocumentChange{
		ID: in.ID, Revision: in.Revision, Action: string(in.Action), Title: in.Title.Value, Body: in.Body.Value,
		CategoryID: in.CategoryId.Value, VersionID: in.VersionId.Value, SourceTicketID: in.SourceTicketId.Value,
		PrivacyChecked: in.PrivacyChecked.Value, Password: in.Password.Value})
	if err != nil {
		return nil, err
	}
	return siteDocHistory(row), nil
}

func (h *OgenHandler) AdminSiteHelpCategorySave(ctx context.Context, in *api.SiteHelpCategoryChange) (api.AdminSiteHelpCategorySaveRes, error) {
	err := h.admin.SaveHelpCategory(ctx, adminSession(ctx), admin.SiteHelpCategory{ID: in.ID, Name: in.Name, Revision: in.Revision}, in.Remove)
	if err != nil {
		return nil, err
	}
	return &api.AdminSiteHelpCategorySaveNoContent{}, nil
}

func publicSiteDoc(d admin.SitePublicDocument) *api.SitePublicDocument {
	return &api.SitePublicDocument{ID: d.ID, Key: api.SiteDocumentKey(d.Key), Title: d.Title, Body: d.Body,
		CategoryId: siteDocID(d.CategoryID), PublishedAt: d.PublishedAt, VersionId: d.VersionID}
}

func (h *OgenHandler) SiteDocumentGet(ctx context.Context, p api.SiteDocumentGetParams) (api.SiteDocumentGetRes, error) {
	row, err := h.admin.PublicDocument(ctx, string(p.Key), 0)
	if errors.Is(err, pgx.ErrNoRows) {
		return &api.SiteDocumentGetNotFound{Code: api.ErrorStringMessageCodeErrorStringMessage, Message: "site_document_unpublished"}, nil
	}
	if err != nil {
		return nil, err
	}
	return publicSiteDoc(row), nil
}

func (h *OgenHandler) SiteHelpGet(ctx context.Context, p api.SiteHelpGetParams) (api.SiteHelpGetRes, error) {
	row, err := h.admin.PublicDocument(ctx, "faq", p.DocumentId)
	if errors.Is(err, pgx.ErrNoRows) {
		return &api.SiteHelpGetNotFound{Code: api.ErrorStringMessageCodeErrorStringMessage, Message: "site_document_unpublished"}, nil
	}
	if err != nil {
		return nil, err
	}
	return publicSiteDoc(row), nil
}

func siteHelpPage(p admin.SiteHelpPage) *api.SiteHelpPage {
	out := &api.SiteHelpPage{Items: make([]api.SitePublicDocument, len(p.Items)), Categories: siteHelpCategories(p.Categories), Total: p.Total}
	for i, item := range p.Items {
		out.Items[i] = *publicSiteDoc(item)
	}
	return out
}

func (h *OgenHandler) SiteHelpList(ctx context.Context, p api.SiteHelpListParams) (api.SiteHelpListRes, error) {
	size := p.Limit.Or(20)
	page, err := h.admin.PublicHelp(ctx, p.Q.Value, p.CategoryId.Value, (p.Page.Or(1)-1)*size, size, false)
	if err != nil {
		return nil, err
	}
	return siteHelpPage(page), nil
}

func (h *OgenHandler) SiteHelpSuggest(ctx context.Context, in *api.SiteHelpQuery) (api.SiteHelpSuggestRes, error) {
	page, err := h.admin.PublicHelp(ctx, in.Text, 0, 0, 3, true)
	if err != nil {
		return nil, err
	}
	return siteHelpPage(page), nil
}

func (h *OgenHandler) SiteHelpVote(ctx context.Context, in *api.SiteHelpVoteInput, p api.SiteHelpVoteParams) (api.SiteHelpVoteRes, error) {
	if err := h.admin.VoteOnHelp(ctx, adminSession(ctx), p.DocumentId, in.VersionId, in.Helpful); err != nil {
		return nil, err
	}
	return &api.SiteHelpVoteNoContent{}, nil
}
