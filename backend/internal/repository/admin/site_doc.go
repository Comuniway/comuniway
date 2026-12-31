// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

type SiteDocument struct {
	ID                                                       int
	Key, Title                                               string
	CategoryID, Revision, DraftVersionID, PublishedVersionID int
	UpdatedAt                                                time.Time
	FromSupport                                              bool
	Helpful, Unhelpful                                       int
}

type SiteDocVersion struct {
	ID          int
	Title, Body string
	CategoryID  int
	CreatedAt   time.Time
	Author      string
}

type SiteDocumentDetail struct {
	Document SiteDocument
	Versions []SiteDocVersion
}

type SiteHelpCategory struct {
	ID       int
	Name     string
	Revision int
}

type SitePublicDocument struct {
	ID               int
	Key, Title, Body string
	CategoryID       int
	PublishedAt      time.Time
	VersionID        int
}

type SiteHelpPage struct {
	Items      []SitePublicDocument
	Categories []SiteHelpCategory
	Total      int
}

func siteDocCategories(ctx context.Context, tx pgx.Tx, public bool) ([]SiteHelpCategory, error) {
	rows, err := tx.Query(ctx, `SELECT c.id,c.name,c.revision FROM site_help_categories c
   WHERE NOT $1::boolean OR EXISTS (SELECT 1 FROM site_public_documents p WHERE p.category_id=c.id)
   ORDER BY lower(c.name),c.id`, public)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[SiteHelpCategory])
}

const siteDocSelect = `SELECT d.id,d.page_key,coalesce(v.title,CASE d.page_key
     WHEN 'rules' THEN 'Правила форума' WHEN 'agreement' THEN 'Пользовательское соглашение'
     WHEN 'privacy' THEN 'Политика конфиденциальности' WHEN 'about' THEN 'О проекте' ELSE '' END),
   coalesce(v.category_id,0),d.revision,coalesce(d.draft_version_id,0),coalesce(d.published_version_id,0),
   d.updated_at,d.source_ticket_id IS NOT NULL,
   (SELECT count(*) FROM site_help_votes b WHERE b.version_id=d.published_version_id AND b.helpful),
   (SELECT count(*) FROM site_help_votes b WHERE b.version_id=d.published_version_id AND NOT b.helpful)
   FROM site_documents d LEFT JOIN site_doc_versions v ON v.id=coalesce(d.draft_version_id,d.published_version_id)`

func (s *Store) SiteDocuments(ctx context.Context, session Session) (items []SiteDocument, categories []SiteHelpCategory, err error) {
	err = s.transaction(ctx, session, read, true, func(tx pgx.Tx, _ string) error {
		rows, e := tx.Query(ctx, siteDocSelect+" ORDER BY d.id")
		if e != nil {
			return e
		}
		items, e = pgx.CollectRows(rows, pgx.RowToStructByPos[SiteDocument])
		if e != nil {
			return e
		}
		categories, e = siteDocCategories(ctx, tx, false)
		return e
	})
	return
}

func siteDocDetail(ctx context.Context, tx pgx.Tx, id int) (out SiteDocumentDetail, err error) {
	rows, e := tx.Query(ctx, siteDocSelect+" WHERE d.id=$1", id)
	if e != nil {
		return out, e
	}
	out.Document, e = pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[SiteDocument])
	if errors.Is(e, pgx.ErrNoRows) {
		return out, ErrConflict
	}
	if e != nil {
		return out, e
	}
	rows, e = tx.Query(ctx, `SELECT v.id,v.title,v.body,coalesce(v.category_id,0),v.created_at,a.name
   FROM site_doc_versions v JOIN users a ON a.id=v.actor_id WHERE v.document_id=$1 ORDER BY v.id DESC`, id)
	if e != nil {
		return out, e
	}
	out.Versions, err = pgx.CollectRows(rows, pgx.RowToStructByPos[SiteDocVersion])
	return
}

func (s *Store) SiteDocumentHistory(ctx context.Context, session Session, id int) (out SiteDocumentDetail, err error) {
	err = s.transaction(ctx, session, read, true, func(tx pgx.Tx, _ string) error {
		var e error
		out, e = siteDocDetail(ctx, tx, id)
		return e
	})
	return
}

const publicDocFields = `p.id,p.page_key,p.title,p.body,coalesce(p.category_id,0),p.published_at,p.version_id`

func (s *Store) PublicDocument(ctx context.Context, key string, id int) (SitePublicDocument, error) {
	if s == nil {
		return SitePublicDocument{}, ErrForbidden
	}
	rows, err := s.pool.Query(ctx, "SELECT "+publicDocFields+` FROM site_public_documents p
     WHERE p.page_key=$1 AND (($1='faq' AND p.id=$2) OR ($1<>'faq' AND $2=0))`, key, id)
	if err != nil {
		return SitePublicDocument{}, err
	}
	return pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[SitePublicDocument])
}

// Suggest using a bounded set of distinct search terms. Plain-text full-text
// search would require every word of a long support question to occur together.
// The question is never persisted, sent elsewhere, or interpolated as SQL.
const suggestHelp = `WITH words AS (
    SELECT word FROM unnest(tsvector_to_array(to_tsvector('russian',$1::text))) word
    WHERE char_length(word)>=3 LIMIT 80
 ), articles AS MATERIALIZED (
    SELECT id,tsvector_to_array(to_tsvector('russian',title)) AS title_words,
              tsvector_to_array(to_tsvector('russian',body)) AS body_words
    FROM site_public_documents WHERE page_key='faq'
 ), scored AS (
    SELECT p.id,sum(CASE WHEN w.word=ANY(p.title_words) THEN 3 ELSE 1 END) AS score
    FROM articles p JOIN words w ON w.word=ANY(p.title_words) OR w.word=ANY(p.body_words)
    GROUP BY p.id
 )
 SELECT ` + publicDocFields + ` FROM site_public_documents p JOIN scored s ON s.id=p.id
 ORDER BY s.score DESC,p.published_at DESC,p.id DESC LIMIT 3`

const searchHelp = ` FROM site_public_documents p WHERE p.page_key='faq' AND ($1::int=0 OR p.category_id=$1)
    AND ($2::text='' OR strpos(lower(p.title),lower($2))>0 OR strpos(lower(p.body),lower($2))>0
      OR to_tsvector('russian',p.title||' '||p.body) @@ plainto_tsquery('russian',$2))`

func (s *Store) PublicHelp(ctx context.Context, query string, category, offset, limit int, suggest bool) (out SiteHelpPage, err error) {
	if s == nil {
		return out, ErrForbidden
	}
	query = strings.TrimSpace(query)
	if strings.ContainsRune(query, 0) || suggest && query == "" {
		return out, ErrInvalid
	}
	err = pgx.BeginTxFunc(ctx, s.pool, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}, func(tx pgx.Tx) error {
		var rows pgx.Rows
		var e error
		if suggest {
			rows, e = tx.Query(ctx, suggestHelp, query)
		} else {
			if e = tx.QueryRow(ctx, "SELECT count(*)"+searchHelp, category, query).Scan(&out.Total); e != nil {
				return e
			}
			rows, e = tx.Query(ctx, "SELECT "+publicDocFields+searchHelp+`
    ORDER BY (strpos(lower(p.title),lower($2))>0) DESC,p.published_at DESC,p.id DESC LIMIT $3 OFFSET $4`, category, query, limit, offset)
		}
		if e != nil {
			return e
		}
		out.Items, e = pgx.CollectRows(rows, pgx.RowToStructByPos[SitePublicDocument])
		if e != nil {
			return e
		}
		if suggest {
			out.Total = len(out.Items)
		}
		out.Categories, e = siteDocCategories(ctx, tx, true)
		return e
	})
	return
}

// Lock the publication so a stale browser cannot rate a replacement article.
func (s *Store) VoteOnHelp(ctx context.Context, session Session, id, version int, helpful bool) error {
	return s.transaction(ctx, session, writeReport, false, func(tx pgx.Tx, _ string) error {
		var current int
		if err := tx.QueryRow(ctx, `SELECT published_version_id FROM site_documents
       WHERE id=$1 AND page_key='faq' AND published_version_id=$2 FOR SHARE`, id, version).Scan(&current); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrConflict
			}
			return err
		}
		_, err := tx.Exec(ctx, `INSERT INTO site_help_votes(version_id,user_id,helpful) VALUES($1,$2,$3)
    ON CONFLICT(version_id,user_id) DO UPDATE SET helpful=excluded.helpful`, current, session.UserID, helpful)
		return err
	})
}
