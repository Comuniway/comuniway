// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"errors"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/comuniway/comuniway/backend/internal/repository/auth"
	"github.com/jackc/pgx/v5"
)

type SecurityCase struct {
	ID, EventID               int64
	Kind, Subject             string
	Revision                  int
	State, Severity, Assignee string
	UpdatedAt                 time.Time
}
type CaseNote struct {
	Revision              int
	Actor, Assignee       string
	At                    time.Time
	State, Severity, Note string
}
type CaseList struct {
	Cases  []SecurityCase
	Total  int
	Owners []string
}
type CaseDetail struct {
	Item       SecurityCase
	Events     []auth.Event
	History    []CaseNote
	TotalNotes int
}

var caseStates = []string{"new", "investigating", "closed", "falsePositive"}
var risks = []string{"low", "medium", "high", "critical"}

const caseSelect = `SELECT c.id,c.event_id,e.kind,coalesce(u.name,actor.name,''),c.revision,c.state,c.severity,
  coalesce(a.name,''),c.updated_at
  FROM security_cases c JOIN security_events e ON e.id=c.event_id
  LEFT JOIN users u ON u.id=e.subject_id LEFT JOIN users actor ON actor.id=e.actor_id
  LEFT JOIN users a ON a.id=c.assignee_id`
const ownerFrom = ` FROM users u JOIN security_factors f ON u.id=f.user_id
    JOIN security_admin_admissions a ON a.user_id=u.id WHERE u.role='superAdmin'
    AND NOT EXISTS(SELECT FROM active_restrictions r WHERE r.user_id=u.id AND r.action='ban')`

func (s *Store) SecurityCases(ctx context.Context, session Session, state, risk string, page int) (out CaseList, err error) {
	if page < 1 || page > 1000000 || state != "all" && !slices.Contains(caseStates, state) || risk != "all" && !slices.Contains(risks, risk) {
		return out, ErrInvalid
	}
	err = s.transaction(ctx, session, read, true, func(tx pgx.Tx, _ string) error {
		const filter = ` WHERE ($1::text='all' OR c.state=$1) AND ($2::text='all' OR c.severity=$2)`
		if e := tx.QueryRow(ctx, "SELECT count(*) FROM security_cases c"+filter, state, risk).Scan(&out.Total); e != nil {
			return e
		}
		rows, e := tx.Query(ctx, caseSelect+filter+` ORDER BY c.updated_at DESC,c.id DESC LIMIT 25 OFFSET $3`, state, risk, (page-1)*25)
		if e != nil {
			return e
		}
		if out.Cases, e = pgx.CollectRows(rows, pgx.RowToStructByPos[SecurityCase]); e != nil {
			return e
		}
		rows, e = tx.Query(ctx, "SELECT u.name"+ownerFrom+" ORDER BY u.name")
		if e != nil {
			return e
		}
		out.Owners, e = pgx.CollectRows(rows, pgx.RowTo[string])
		return e
	})
	return
}

func getCase(ctx context.Context, tx pgx.Tx, id int64) (SecurityCase, error) {
	rows, e := tx.Query(ctx, caseSelect+" WHERE c.id=$1", id)
	if e != nil {
		return SecurityCase{}, e
	}
	c, e := pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[SecurityCase])
	if errors.Is(e, pgx.ErrNoRows) {
		e = ErrInvalid
	}
	return c, e
}

func (s *Store) SecurityCase(ctx context.Context, session Session, id int64, page int) (out CaseDetail, err error) {
	if id <= 0 || page < 1 || page > 1000000 {
		return out, ErrInvalid
	}
	err = s.transaction(ctx, session, read, true, func(tx pgx.Tx, _ string) error {
		var e error
		out.Item, e = getCase(ctx, tx, id)
		if e != nil {
			return e
		}
		out.TotalNotes = out.Item.Revision
		out.Events, e = operationRows[auth.Event](ctx, tx, `SELECT e.id,e.at,e.kind,e.device,e.network,coalesce(u.name,''),coalesce(a.name,''),'','',e.operation,e.level
          FROM security_case_events l JOIN security_events e ON l.event_id=e.id
          LEFT JOIN users u ON e.subject_id=u.id LEFT JOIN users a ON e.actor_id=a.id
          WHERE l.case_id=$1 ORDER BY e.at,e.id`, id)
		if e != nil {
			return e
		}
		out.History, e = operationRows[CaseNote](ctx, tx, `SELECT h.revision,coalesce(a.name,''),coalesce(u.name,''),h.at,h.state,h.severity,h.note
          FROM security_case_history h LEFT JOIN users a ON h.actor_id=a.id LEFT JOIN users u ON h.assignee_id=u.id
          WHERE h.case_id=$1 ORDER BY h.revision DESC LIMIT 25 OFFSET $2`, id, (page-1)*25)
		return e
	})
	return
}

// Never correlate two anonymous visitors by a shared or truncated network.
// For identified accounts keep at most 50 events closest to the selected event.
const freezeCaseEvents = `INSERT INTO security_case_events(case_id,event_id)
  SELECT $1,e.id FROM security_events root JOIN security_events e
    ON e.at BETWEEN root.at-interval '15 minutes' AND root.at+interval '15 minutes'
    AND (e.id=root.id OR e.subject_id=coalesce(root.subject_id,root.actor_id)
       OR e.actor_id=coalesce(root.subject_id,root.actor_id))
  WHERE root.id=$2
  ORDER BY (root.id=e.id) DESC,abs(extract(epoch FROM e.at-root.at)),e.id DESC LIMIT 50`

func (s *Store) SaveSecurityCase(ctx context.Context, session Session, in SecurityCase, note string) (out SecurityCase, err error) {
	note = strings.TrimSpace(note)
	in.Assignee = strings.TrimSpace(in.Assignee)
	invalid := strings.IndexFunc(note, func(r rune) bool { return unicode.IsControl(r) && r != '\n' && r != '\r' && r != '\t' }) >= 0
	if in.ID < 0 || in.EventID < 1 || in.Revision < 0 || (in.ID == 0) != (in.Revision == 0) || note == "" || invalid || utf8.RuneCountInString(note) > 1000 ||
		!slices.Contains(caseStates, in.State) || !slices.Contains(risks, in.Severity) ||
		in.Assignee == "" && in.State != "new" || in.ID == 0 && in.State != "new" {
		return out, ErrInvalid
	}

	err = s.transaction(ctx, session, writeReport, true, func(tx pgx.Tx, _ string) error {
		var owner *int
		if in.Assignee != "" {
			e := tx.QueryRow(ctx, "SELECT u.id"+ownerFrom+" AND u.name=$1 FOR SHARE OF u,f,a", in.Assignee).Scan(&owner)
			if errors.Is(e, pgx.ErrNoRows) {
				return ErrInvalid
			}
			if e != nil {
				return e
			}
		}
		id := in.ID
		if id == 0 {
			e := tx.QueryRow(ctx, `INSERT INTO security_cases(event_id,state,severity,assignee_id)
              SELECT id,$2,$3,$4 FROM security_events WHERE id=$1
              ON CONFLICT(event_id) DO NOTHING RETURNING id`, in.EventID, in.State, in.Severity, owner).Scan(&id)
			if errors.Is(e, pgx.ErrNoRows) {
				return ErrConflict
			}
			if e != nil {
				return e
			}
			if _, e = tx.Exec(ctx, freezeCaseEvents, id, in.EventID); e != nil {
				return e
			}
		} else {
			res, e := tx.Exec(ctx, `UPDATE security_cases SET state=$4,severity=$5,assignee_id=$6,
              revision=revision+1,updated_at=clock_timestamp()
              WHERE id=$1 AND event_id=$2 AND revision=$3`, id, in.EventID, in.Revision, in.State, in.Severity, owner)
			if e != nil {
				return e
			}
			if res.RowsAffected() != 1 {
				return ErrConflict
			}
		}
		// Notes are private to the investigation. The security event records
		// only its reference, disposition and a commitment to the note.
		_, e := tx.Exec(ctx, `WITH h AS (
          INSERT INTO security_case_history(case_id,revision,actor_id,assignee_id,severity,state,note)
          SELECT id,revision,$2,assignee_id,severity,state,$3 FROM security_cases WHERE id=$1 RETURNING *)
          INSERT INTO security_events(actor_id,kind,operation,following)
          SELECT actor_id,'incident_updated','AdminCaseSave',jsonb_build_object(
            'case',case_id,'revision',revision,'state',state,'severity',severity,'assignee',assignee_id,
            'noteDigest',encode(sha256(convert_to(note,'UTF8')),'hex')) FROM h`, id, session.UserID, note)
		if e != nil {
			return e
		}
		out, e = getCase(ctx, tx, id)
		return e
	})
	return
}
