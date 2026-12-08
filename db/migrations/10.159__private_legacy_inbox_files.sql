-- 9.26 made unidentified historical uploads public. Inbox and payment-slip filenames are
-- identifiable, including the timestamp prefix added by the storage layer.
-- The generic download route also treats these names as private before this
-- migration runs, so rollout order does not expose them during deployment.
BEGIN;

UPDATE files
   SET visibility = 'private'
 WHERE deleted_at IS NULL
   AND visibility IS DISTINCT FROM 'private'
   AND (
     filename ~ '^([0-9]+-)?(bms-inbox-|line-(image|video|audio)-[0-9]+[.])'
     OR filename ~ '^([0-9]+-)?(checkout|board-game-reservation)-'
   );

COMMIT;

-- ROLLBACK: Do not make these customer attachments public again. Restore a
-- verified pre-migration backup only under a separately reviewed access plan.
