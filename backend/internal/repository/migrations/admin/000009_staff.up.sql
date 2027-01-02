-- Staff powers are deliberately separate from users.role. A forum moderator
-- receives no implicit authority, and no role can grant superAdmin access.
CREATE TABLE admin_staff_roles (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 60 AND lower(name) <> 'superadmin'),
    rank INTEGER NOT NULL CHECK (rank BETWEEN 1 AND 3),
    permissions TEXT[] NOT NULL CHECK (
        'reports' = ANY(permissions) AND
        permissions <@ ARRAY['reports','hide','warn','mute','banTemporary','appeals','banPermanent','categories','filters'] AND
        (rank >= 2 OR NOT permissions && ARRAY['banTemporary','appeals']) AND
        (rank >= 3 OR NOT permissions && ARRAY['banPermanent','categories','filters'])
    ),
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
    preset BOOLEAN NOT NULL DEFAULT false
);

CREATE UNIQUE INDEX admin_staff_role_names ON admin_staff_roles(lower(name));
INSERT INTO admin_staff_roles(name,rank,permissions,preset) VALUES
    ('Модератор',1,ARRAY['reports','hide','warn','mute'],true),
    ('Старший модератор',2,ARRAY['reports','hide','warn','mute','banTemporary','appeals'],true),
    ('Администратор',3,ARRAY['reports','hide','warn','mute','banTemporary','appeals','banPermanent','categories','filters'],true);

-- Retain revoked revisions (NULL role_id) so an old form cannot accidentally
-- grant privileges again. An empty category set never means global access.
CREATE TABLE admin_staff_grants (
    user_id INTEGER PRIMARY KEY REFERENCES users(id),
    role_id INTEGER REFERENCES admin_staff_roles(id),
    granted_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
    granted_by INTEGER NOT NULL REFERENCES users(id),
    all_categories BOOLEAN NOT NULL DEFAULT false,
    expires_at TIMESTAMPTZ,
    suspended BOOLEAN NOT NULL DEFAULT false,
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
    CHECK (user_id <> granted_by)
);
CREATE INDEX admin_staff_grants_role ON admin_staff_grants(role_id);

CREATE TABLE admin_staff_categories (
    user_id INTEGER NOT NULL REFERENCES admin_staff_grants(user_id) ON DELETE CASCADE,
    category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id,category_id)
);
CREATE INDEX admin_staff_category_lookup ON admin_staff_categories(category_id);

-- Keep a readable snapshot even after a role is renamed or removed.
CREATE TABLE admin_staff_history (
    id SERIAL PRIMARY KEY,
    actor_id INTEGER NOT NULL REFERENCES users(id),
    user_id INTEGER REFERENCES users(id),
    role_id INTEGER NOT NULL,
    action TEXT NOT NULL CHECK (action IN ('createRole','editRole','removeRole','grant','edit','suspend','resume','revoke')),
    subject TEXT NOT NULL,
    detail TEXT NOT NULL,
    reason TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 1000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX admin_staff_history_user ON admin_staff_history(user_id,id DESC);

CREATE VIEW admin_active_staff AS
SELECT g.user_id, g.role_id, r.rank,
       CASE WHEN g.all_categories THEN r.permissions
            ELSE array_remove(array_remove(r.permissions,'categories'),'filters') END AS permissions,
       g.all_categories
FROM admin_staff_grants g
JOIN admin_staff_roles r ON r.id = g.role_id
JOIN users u ON u.id = g.user_id
WHERE u.role IN ('member','moderator') AND NOT g.suspended
  AND (g.expires_at IS NULL OR g.expires_at > statement_timestamp())
  AND (g.all_categories OR EXISTS (SELECT 1 FROM admin_staff_categories c WHERE c.user_id = g.user_id))
  AND NOT EXISTS (SELECT 1 FROM active_restrictions a WHERE a.user_id = g.user_id AND a.action = 'ban');

-- NULL category means a site-wide action. Category 0 is an actual section.
CREATE FUNCTION admin_staff_can(p_actor INTEGER, p_permission TEXT, p_category INTEGER)
RETURNS BOOLEAN LANGUAGE SQL STABLE AS $$
    SELECT EXISTS (SELECT 1 FROM users u WHERE u.id = p_actor AND u.role='superAdmin')
        OR EXISTS (
            SELECT 1 FROM admin_active_staff a
            WHERE a.user_id = p_actor AND p_permission = ANY(a.permissions)
              AND (a.all_categories OR EXISTS (
                  SELECT 1 FROM admin_staff_categories c
                  WHERE c.user_id = p_actor AND c.category_id = p_category
              ))
        );
$$;
