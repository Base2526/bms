-- Read-only target diagnostic for migration 10.159. No names, ids, or file contents leave the DB.
-- Run with an authorized read-only role before rollout and again after migration.
SELECT CASE
         WHEN filename ~ '^([0-9]+-)?(bms-inbox-|line-(image|video|audio)-[0-9]+[.])'
           THEN 'inbox'
         WHEN filename ~ '^([0-9]+-)?(checkout|board-game-reservation)-'
           THEN 'payment_slip'
       END AS file_kind,
       COALESCE(visibility, '<NULL>') AS visibility,
       count(*) AS file_count,
       count(*) FILTER (WHERE tenant_id IS NULL) AS missing_tenant_count
  FROM files
 WHERE deleted_at IS NULL
   AND (filename ~ '^([0-9]+-)?(bms-inbox-|line-(image|video|audio)-[0-9]+[.])'
        OR filename ~ '^([0-9]+-)?(checkout|board-game-reservation)-')
 GROUP BY 1, 2
 ORDER BY 1, 2;
