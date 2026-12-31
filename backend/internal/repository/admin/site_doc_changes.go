// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

type SiteDocumentChange struct {
	ID, Revision, CategoryID, VersionID, SourceTicketID int
	Action, Title, Body, Password                       string
	PrivacyChecked                                      bool
}

func siteDocError(err error) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrConflict
	}
	if e, ok := errors.AsType[*pgconn.PgError](err); ok && (e.Code == "23505" || e.Code == "23503") {
		return ErrConflict
	}
	return err
}

func siteDocLabel(value string, limit int) bool {
	n := utf8.RuneCountInString(value)
	return n >= 2 && n <= limit && strings.IndexFunc(value, func(r rune) bool { return unicode.IsControl(r) || unicode.In(r, unicode.Cf) }) < 0
}

func (s *Store) SaveHelpCategory(ctx context.Context, session Session, c SiteHelpCategory, remove bool) error {
	return s.siteWrite(ctx, session, "", false, func(tx pgx.Tx) error {
		c.Name = strings.Join(strings.Fields(c.Name), " ")
		if (c.ID == 0) != (c.Revision == 0) || remove && c.ID == 0 || !remove && !siteDocLabel(c.Name, 70) {
			return ErrInvalid
		}
		var detail string
		var err error
		switch {
		case remove:
			detail = "Удалена категория помощи"
			err = tx.QueryRow(ctx, `DELETE FROM site_help_categories WHERE id=$1 AND revision=$2 RETURNING name`, c.ID, c.Revision).Scan(&c.Name)
		case c.ID == 0:
			detail = "Создана категория помощи"
			err = tx.QueryRow(ctx, "INSERT INTO site_help_categories(name) VALUES($1) RETURNING id", c.Name).Scan(&c.ID)
		default:
			detail = "Изменена категория помощи"
			err = tx.QueryRow(ctx, `UPDATE site_help_categories SET name=$3,revision=revision+1
      WHERE id=$1 AND revision=$2 RETURNING id`, c.ID, c.Revision, c.Name).Scan(&c.ID)
		}
		if err != nil {
			return siteDocError(err)
		}
		_, err = tx.Exec(ctx, `INSERT INTO site_audit(actor_id,action,entity_id,detail)
      VALUES($1,'site_help',$2,$3)`, session.UserID, c.ID, detail+" · "+c.Name)
		return err
	})
}

// The form starts blank. Never populate the article from ticket SQL. Check
// eligibility under a lock and reject obvious accidental pastes without
// returning private messages or requester details to the editor.
func verifyHelpSource(ctx context.Context, tx pgx.Tx, actor, ticket int, title, body string) error {
	var copied bool
	err := tx.QueryRow(ctx, `SELECT
   lower(u.name)=ANY(regexp_split_to_array(lower($3),'[^[:alnum:]_]+'))
   OR strpos(lower($3),lower(u.email))>0
   OR (length(btrim(u.display_name))>2 AND strpos(lower($3),lower(btrim(u.display_name)))>0)
   OR EXISTS (SELECT 1 FROM support_messages m WHERE m.ticket_id=t.id AND
       (lower(btrim(m.body))=lower($4) OR
       (length(btrim(m.body))>=15 AND strpos(lower($3),lower(btrim(m.body)))>0)))
   FROM support_tickets t JOIN users u ON u.id=t.requester_id
   WHERE t.id=$1 AND t.status IN ('resolved','closed') AND t.category<>'staff'
     AND t.target_id IS NULL AND NOT t.escalated AND support_can_view($2,t.id)
   FOR SHARE OF t`, ticket, actor, title+"\n"+body, body).Scan(&copied)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrConflict
	}
	if err != nil {
		return err
	}
	if copied {
		return ErrInvalid
	}
	return nil
}

func storeSiteDraft(ctx context.Context, tx pgx.Tx, actor, id, source int, key string, v SiteDocVersion) (int, error) {
	v.Title = strings.Join(strings.Fields(v.Title), " ")
	v.Body = strings.TrimSpace(v.Body)
	if (key == "faq") != (v.CategoryID > 0) || !siteDocLabel(v.Title, 150) || v.Body == "" ||
		utf8.RuneCountInString(v.Body) > 30000 || strings.ContainsRune(v.Body, 0) ||
		strings.Contains(strings.ToLower(v.Body), "/api/support/images/") {
		return 0, ErrInvalid
	}
	if source > 0 {
		if err := verifyHelpSource(ctx, tx, actor, source, v.Title, v.Body); err != nil {
			return 0, err
		}
	}
	var version int
	err := tx.QueryRow(ctx, `INSERT INTO site_doc_versions(document_id,category_id,actor_id,title,body)
    VALUES($1,nullif($2::integer,0),$3,$4,$5) RETURNING id`, id, v.CategoryID, actor, v.Title, v.Body).Scan(&version)
	return version, siteDocError(err)
}

func loadSiteVersion(ctx context.Context, tx pgx.Tx, id, version int) (v SiteDocVersion, err error) {
	err = tx.QueryRow(ctx, `SELECT title,body,coalesce(category_id,0) FROM site_doc_versions
   WHERE document_id=$1 AND id=$2`, id, version).Scan(&v.Title, &v.Body, &v.CategoryID)
	return v, siteDocError(err)
}

func (s *Store) ChangeDocument(ctx context.Context, session Session, in SiteDocumentChange) (out SiteDocumentDetail, err error) {
	critical := in.Action == "publish" || in.Action == "unpublish"
	err = s.siteWrite(ctx, session, in.Password, critical, func(tx pgx.Tx) error {
		actor, id := session.UserID, in.ID
		var draft, published, source int
		var key, action string
		var e error
		if id == 0 {
			if in.Action != "save" || in.Revision != 0 {
				return ErrInvalid
			}
			key, source = "faq", in.SourceTicketID
			e = tx.QueryRow(ctx, `INSERT INTO site_documents(page_key,source_ticket_id)
      VALUES('faq',nullif($1::integer,0)) RETURNING id`, source).Scan(&id)
		} else {
			if in.SourceTicketID != 0 {
				return ErrInvalid
			}
			e = tx.QueryRow(ctx, `SELECT page_key,coalesce(draft_version_id,0),coalesce(published_version_id,0),
      coalesce(source_ticket_id,0) FROM site_documents WHERE id=$1 AND revision=$2 FOR UPDATE`,
				id, in.Revision).Scan(&key, &draft, &published, &source)
		}
		if e != nil {
			return siteDocError(e)
		}
		switch in.Action {
		case "save":
			action = "Сохранён черновик"
			draft, e = storeSiteDraft(ctx, tx, actor, id, source, key, SiteDocVersion{Title: in.Title, Body: in.Body, CategoryID: in.CategoryID})
		case "restore":
			v, err := loadSiteVersion(ctx, tx, id, in.VersionID)
			if err != nil {
				return err
			}
			draft, e = storeSiteDraft(ctx, tx, actor, id, source, key, v)
			action = fmt.Sprintf("Восстановлена версия №%d в черновик", in.VersionID)
		case "publish":
			if draft == 0 || draft != in.VersionID {
				return ErrConflict
			}
			action = "Опубликована версия"
			if source != 0 {
				if !in.PrivacyChecked {
					return ErrInvalid
				}
				v, err := loadSiteVersion(ctx, tx, id, draft)
				if err != nil {
					return err
				}
				if err = verifyHelpSource(ctx, tx, actor, source, v.Title, v.Body); err != nil {
					return err
				}
				action = "Проверена конфиденциальность и опубликована версия"
			}
			_, e = tx.Exec(ctx, `INSERT INTO site_doc_releases(version_id,actor_id,privacy_checked)
     VALUES($1,$2,$3)`, draft, actor, in.PrivacyChecked)
			published, draft = draft, 0
		case "unpublish":
			if published == 0 || published != in.VersionID {
				return ErrConflict
			}
			action = "Снята с публикации версия"
			// Keep an independent draft. Otherwise make a private copy that can be
			// edited and reapproved even if the original support ticket reopened.
			if draft == 0 {
				e = tx.QueryRow(ctx, `INSERT INTO site_doc_versions(document_id,category_id,actor_id,title,body)
       SELECT document_id,category_id,$3,title,body FROM site_doc_versions
       WHERE document_id=$1 AND id=$2 RETURNING id`, id, published, actor).Scan(&draft)
			}
			published = 0
		default:
			return ErrInvalid
		}
		if e != nil {
			return siteDocError(e)
		}
		_, e = tx.Exec(ctx, `UPDATE site_documents SET draft_version_id=nullif($2::integer,0),
    published_version_id=nullif($3::integer,0),revision=$4,updated_at=statement_timestamp(),
    published_at=CASE WHEN $3=0 THEN NULL WHEN published_version_id=$3 THEN published_at ELSE statement_timestamp() END
    WHERE id=$1`, id, draft, published, in.Revision+1)
		if e != nil {
			return e
		}
		scope := "site_document"
		if key == "faq" {
			scope = "site_help"
		}
		version := draft
		if critical {
			version = in.VersionID
		}
		_, e = tx.Exec(ctx, `INSERT INTO site_audit(actor_id,action,entity_id,detail) VALUES($1,$2,$3,$4)`,
			actor, scope, id, fmt.Sprintf("%s №%d · %s", action, version, key))
		if e != nil {
			return e
		}
		out, e = siteDocDetail(ctx, tx, id)
		return e
	})
	return
}
