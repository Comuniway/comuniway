// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"errors"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
)

func (s *Store) Templates(ctx context.Context, session Session) (items []db.DecisionTemplate, err error) {
	err = s.authorized(ctx, session, read, func(q *db.Queries) error {
		var e error
		items, e = q.DecisionTemplates(ctx)
		return e
	})
	return
}

func (s *Store) SaveTemplate(ctx context.Context, session Session, in db.UpdateTemplateParams) error {
	return s.authorized(ctx, session, writeReport, func(q *db.Queries) error {
		in.Name = strings.Join(strings.Fields(in.Name), " ")
		in.Body = strings.TrimSpace(in.Body)
		if !validNote(in.Name) || utf8.RuneCountInString(in.Name) > 80 || !validNote(in.Body) {
			return ErrInvalid
		}
		action := "template_edit"
		var err error
		if in.ID == 0 {
			action = "template_create"
			in.ID, err = q.CreateTemplate(ctx, db.CreateTemplateParams{Name: in.Name, Body: in.Body})
		} else {
			err = changed(q.UpdateTemplate(ctx, in))
		}
		if pg, ok := errors.AsType[*pgconn.PgError](err); ok && pg.ConstraintName == "decision_templates_name" {
			return ErrTemplateName
		}
		if err != nil {
			return err
		}
		return q.RecordReviewEvent(ctx, db.RecordReviewEventParams{ActorID: int32(session.UserID), Subject: "template", Action: action,
			TargetID: in.ID, Label: in.Name, Note: in.Body})
	})
}

func (s *Store) DeleteTemplate(ctx context.Context, session Session, in db.DeleteTemplateParams) error {
	return s.authorized(ctx, session, writeReport, func(q *db.Queries) error {
		item, err := q.DeleteTemplate(ctx, in)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrConflict
		}
		if err != nil {
			return err
		}
		return q.RecordReviewEvent(ctx, db.RecordReviewEventParams{ActorID: int32(session.UserID), Subject: "template",
			Action: "template_delete", TargetID: item.ID, Label: item.Name, Note: item.Body})
	})
}
