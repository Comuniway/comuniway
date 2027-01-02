-- Grant support categories explicitly. Existing moderators receive no new access.
ALTER TABLE admin_staff_roles DROP CONSTRAINT admin_staff_roles_check;
ALTER TABLE admin_staff_roles ADD CONSTRAINT admin_staff_roles_permissions_check CHECK (
    cardinality(permissions)>0
    AND permissions <@ ARRAY['reports','hide','warn','mute','banTemporary','appeals','banPermanent','categories','filters',
                             'supportTechnical','supportAccount','supportIdea','supportOther']
    AND ('reports'=ANY(permissions) OR permissions <@ ARRAY['supportTechnical','supportAccount','supportIdea','supportOther'])
    AND (rank>=2 OR NOT permissions && ARRAY['banTemporary','appeals'])
    AND (rank>=3 OR NOT permissions && ARRAY['banPermanent','categories','filters'])
);

-- A user-defined role may already have the preferred display name.
INSERT INTO admin_staff_roles(name,rank,permissions,preset)
SELECT CASE WHEN n=0 THEN 'Специалист поддержки' ELSE 'Специалист поддержки '||n END,
       1,ARRAY['supportTechnical','supportAccount','supportIdea','supportOther'],true
FROM generate_series(0,(SELECT count(*)::int FROM admin_staff_roles)) n
WHERE NOT EXISTS (SELECT 1 FROM admin_staff_roles r WHERE lower(r.name)=
     lower(CASE WHEN n=0 THEN 'Специалист поддержки' ELSE 'Специалист поддержки '||n END))
ORDER BY n LIMIT 1;

-- Pure support grants have no forum scope. Switching such a role to
-- moderation never implicitly grants access to any forum section.
CREATE OR REPLACE VIEW admin_active_staff AS
SELECT g.user_id, g.role_id, r.rank,
       CASE WHEN g.all_categories THEN r.permissions
            ELSE array_remove(array_remove(r.permissions,'categories'),'filters') END AS permissions,
       g.all_categories
FROM admin_staff_grants g
JOIN admin_staff_roles r ON r.id = g.role_id
JOIN users u ON u.id = g.user_id
WHERE u.role IN ('member','moderator') AND NOT g.suspended
  AND (g.expires_at IS NULL OR g.expires_at > statement_timestamp())
  AND (NOT ('reports'=ANY(r.permissions)) OR g.all_categories OR EXISTS (SELECT 1 FROM admin_staff_categories c WHERE c.user_id = g.user_id))
  AND NOT EXISTS (SELECT 1 FROM active_restrictions a WHERE a.user_id = g.user_id AND a.action = 'ban');

CREATE FUNCTION admin_support_can(p_actor INTEGER,p_category TEXT)
RETURNS BOOLEAN LANGUAGE SQL STABLE AS $$
    SELECT EXISTS (SELECT 1 FROM users WHERE id=p_actor AND role='superAdmin')
        OR EXISTS (
            SELECT 1 FROM admin_active_staff a
            WHERE a.user_id=p_actor AND CASE p_category
                WHEN 'technical' THEN 'supportTechnical'
                WHEN 'account' THEN 'supportAccount'
                WHEN 'idea' THEN 'supportIdea'
                WHEN 'other' THEN 'supportOther'
            END = ANY(a.permissions)
        );
$$;
