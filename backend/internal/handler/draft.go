// SPDX-License-Identifier: MIT

package handler

import (
	"context"
	"errors"
	"strings"

	"github.com/comuniway/comuniway/backend/internal/apperror"
	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
)

func (h *UserHandler) MyPostDraft(ctx context.Context) (api.MyPostDraftRes, error) {
	userID, err := postViewer(ctx, true)
	if err != nil {
		return nil, err
	}
	revision, raw, err := h.userService.Draft(ctx, userID)
	if err != nil {
		return nil, err
	}
	state := &api.PostDraftState{UserId: userID, Revision: revision}
	if raw != nil {
		var draft api.PostDraft
		if err := draft.UnmarshalJSON(raw); err != nil {
			return nil, err
		}
		state.Draft.SetTo(draft)
	}
	return state, nil
}

func (h *UserHandler) SavePostDraft(ctx context.Context, req *api.PostDraftState) (api.SavePostDraftRes, error) {
	userID, err := postViewer(ctx, true)
	if err != nil {
		return nil, err
	}
	// An open editor must not overwrite another account's draft after a session change.
	if req.UserId != userID {
		return (*api.SavePostDraftConflict)(apiError("The account has changed")), nil
	}
	var raw []byte
	if draft, ok := req.Draft.Get(); ok {
		fields := []string{draft.Title, draft.Description, draft.Category.ID, draft.Category.Name}
		fields = append(fields, draft.Tags...)
		fields = append(fields, draft.FileUrl...)
		for _, field := range fields {
			if strings.ContainsRune(field, 0) {
				return (*api.SavePostDraftBadRequest)(apiError("Invalid draft text")), nil
			}
		}
		raw, err = draft.MarshalJSON()
		if err != nil {
			return nil, err
		}
	}
	revision, err := h.userService.SaveDraft(ctx, userID, req.Revision, raw)
	if errors.Is(err, apperror.DraftConflictError) {
		return (*api.SavePostDraftConflict)(apiError("The draft has changed")), nil
	}
	if err != nil {
		return nil, err
	}
	return &api.PostDraftState{UserId: userID, Revision: revision, Draft: req.Draft}, nil
}
