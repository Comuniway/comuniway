// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"errors"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"golang.org/x/text/unicode/norm"

	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
)

type CategoryInput struct{ Name, Description string }

func nameKey(s string) string {
	return strings.ToLower(norm.NFKC.String(strings.Join(strings.Fields(s), " ")))
}

func (in *CategoryInput) validate(categories []db.Category, except int) error {
	in.Name = norm.NFC.String(strings.Join(strings.Fields(in.Name), " "))
	in.Description = strings.TrimSpace(in.Description)
	key := nameKey(in.Name)
	if key == "" || utf8.RuneCountInString(in.Name) > 80 || utf8.RuneCountInString(in.Description) > 300 ||
		strings.IndexFunc(in.Name, func(r rune) bool { return unicode.IsControl(r) || unicode.In(r, unicode.Cf) }) != -1 ||
		strings.ContainsRune(in.Description, 0) {
		return ErrInvalid
	}
	if key == "default" || key == "общее обсуждение" || key == "все разделы" {
		return ErrDuplicate
	}
	for _, c := range categories {
		if int(c.ID) != except && nameKey(c.Name) == key {
			return ErrDuplicate
		}
	}
	return nil
}

func (s *Store) Create(ctx context.Context, session Session, in CategoryInput) error {
	return s.globalPermission(ctx, session, writeCategories, "categories", func(q *db.Queries) error {
		categories, err := q.GetAllCategories(ctx)
		if err != nil {
			return err
		}
		if err := in.validate(categories, -1); err != nil {
			return err
		}
		id, err := q.AdminCategoryCreate(ctx, db.AdminCategoryCreateParams{Name: in.Name, Description: in.Description})
		if err != nil {
			return err
		}
		return recordChange(ctx, q, session, "categories", "create", id, in.Name, in.Description)
	})
}

func (s *Store) Update(ctx context.Context, session Session, id, revision int, in CategoryInput) error {
	return s.globalPermission(ctx, session, writeCategories, "categories", func(q *db.Queries) error {
		if id == 0 {
			return ErrProtected
		}
		categories, err := q.GetAllCategories(ctx)
		if err != nil {
			return err
		}
		if err := in.validate(categories, id); err != nil {
			return err
		}
		if err := changed(q.AdminCategoryUpdate(ctx, db.AdminCategoryUpdateParams{
			ID: int32(id), Revision: int32(revision), Name: in.Name, Description: in.Description,
		})); err != nil {
			return err
		}
		label := in.Name
		for _, c := range categories {
			if c.ID == int32(id) && c.Name != in.Name {
				label = c.Name + " → " + in.Name
			}
		}
		return recordChange(ctx, q, session, "categories", "edit", int32(id), label, in.Description)
	})
}

func (s *Store) Delete(ctx context.Context, session Session, id, revision int) error {
	return s.globalPermission(ctx, session, writeCategories, "categories", func(q *db.Queries) error {
		if id == 0 {
			return ErrProtected
		}
		previous, err := q.AdminLockCategory(ctx, int32(id))
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrConflict
		}
		if err != nil {
			return err
		}
		n, err := q.AdminCategoryDelete(ctx, db.AdminCategoryDeleteParams{ID: int32(id), Revision: int32(revision)})
		// A publish can win the race after the NOT EXISTS snapshot. Both
		// RESTRICT and a foreign-key violation mean the section is occupied.
		if e, ok := errors.AsType[*pgconn.PgError](err); ok && e.ConstraintName == "posts_category_fk" && (e.Code == "23001" || e.Code == "23503") {
			return ErrNotEmpty
		}
		if err != nil {
			return err
		}
		if n > 0 {
			return recordChange(ctx, q, session, "categories", "delete", int32(id), previous, "")
		}
		categories, err := q.AdminCategories(ctx)
		if err != nil {
			return err
		}
		for _, c := range categories {
			if int(c.ID) == id && c.PostCount > 0 {
				return ErrNotEmpty
			}
		}
		return ErrConflict
	})
}

func (s *Store) Order(ctx context.Context, session Session, previous, ids []int) error {
	return s.globalPermission(ctx, session, writeCategories, "categories", func(q *db.Queries) error {
		categories, err := q.GetAllCategories(ctx)
		if err != nil {
			return err
		}
		if len(previous) != len(categories) {
			return ErrConflict
		}
		if len(ids) == 0 || len(ids) != len(categories) {
			return ErrInvalid
		}
		if ids[0] != 0 {
			return ErrProtected
		}
		remaining := make(map[int]bool, len(ids))
		for i, c := range categories {
			if previous[i] != int(c.ID) {
				return ErrConflict
			}
			remaining[int(c.ID)] = true
		}
		order := make([]int32, len(ids))
		for i, id := range ids {
			if !remaining[id] {
				return ErrInvalid
			}
			delete(remaining, id)
			order[i] = int32(id)
		}
		if err := q.AdminCategoryOrder(ctx, order); err != nil {
			return err
		}
		names := make(map[int]string, len(categories))
		for _, c := range categories {
			names[int(c.ID)] = c.Name
		}
		labels := make([]string, 0, len(ids)-1)
		for _, id := range ids[1:] {
			labels = append(labels, names[id])
		}
		return recordChange(ctx, q, session, "categories", "order", -1, strings.Join(labels, " · "), "")
	})
}
