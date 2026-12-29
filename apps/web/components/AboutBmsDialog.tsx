'use client';

// The version, state and device facts support asks for. Opened by platform admins only (AdminSidebar).
import { useEffect, useState, type ReactNode } from 'react';
import { Alert, Button, Modal, Typography, message } from 'antd';
import { CopyOutlined, ReloadOutlined } from '@ant-design/icons';
import { gql, useQuery } from '@apollo/client';
import { useRealtimeStatus } from '@/components/realtime/RealtimeProvider';
import { describeBrowser, pageVersion, timeZoneName } from '@/lib/aboutBms';
import { useI18n } from '@/lib/i18nContext';
import { copyTextToClipboard } from '@/lib/pos/clipboard';

const Q_ABOUT = gql`query AboutBms { bmsServerRelease bmsServerAbout { builtAt deployment databaseOk } }`;
/** Fixed when this page's code was built, unlike everything the query answers. */
const PAGE_BUILT_AT = process.env.NEXT_PUBLIC_BUILD_TIME;

type Tone = 'success' | 'warning' | 'danger' | 'secondary' | undefined;
type Row = { key: string; label: string; value: string; tone?: Tone; code?: boolean };

export default function AboutBmsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, lang } = useI18n();
  const { status: realtime } = useRealtimeStatus();
  const { data, loading, error } = useQuery(Q_ABOUT, {
    skip: !open, fetchPolicy: 'network-only', errorPolicy: 'none',
  });
  const [device, setDevice] = useState<{ browser: string; screen: string; time: string } | null>(null);

  const locale = lang === 'th' ? 'th-TH' : 'en-GB';
  const unknown = t('admin.about_unknown');
  useEffect(() => {
    if (!open) return;
    const read = () => {
      const { browser, os } = describeBrowser(navigator.userAgent, navigator.maxTouchPoints);
      const now = new Date();
      setDevice({
        browser: [browser, os].filter(Boolean).join(' · ') || unknown,
        screen: `${window.innerWidth} × ${window.innerHeight}`,
        time: `${now.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })} (${timeZoneName(now.getTimezoneOffset())})`,
      });
    };
    read();
    window.addEventListener('resize', read);
    const timer = setInterval(read, 15_000);
    return () => { window.removeEventListener('resize', read); clearInterval(timer); };
  }, [open, locale, unknown]);

  const about = error ? null : data?.bmsServerAbout;
  const waiting = loading && !about;
  const checked = (value: string) => waiting ? t('admin.about_checking') : value;
  const builtAt = (value: string | null | undefined) => value && Number.isFinite(Date.parse(value))
    ? new Date(value).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok' })
    : unknown;
  const release: string | null = about ? data?.bmsServerRelease?.slice(0, 9) ?? null : null;
  const version = pageVersion(PAGE_BUILT_AT, about?.builtAt);

  const live: { value: string; tone: Tone } = realtime === 'connected' ? { value: t('admin.about_live_connected'), tone: 'success' }
    : realtime === 'offline' ? { value: t('admin.about_live_offline'), tone: 'danger' }
    : realtime === 'degraded' ? { value: t('admin.about_live_degraded'), tone: 'warning' }
    : { value: t('admin.about_live_connecting'), tone: 'secondary' };

  const sections: { title: string; rows: Row[] }[] = [
    { title: t('admin.about_version'), rows: [
      { key: 'build', label: t('admin.build_id'), value: checked(release ?? t('admin.build_id_unavailable')), code: Boolean(release) },
      { key: 'built', label: t('admin.about_built_at'), value: checked(builtAt(about?.builtAt)) },
      { key: 'deployment', label: t('admin.about_deployment'), value: checked(!about ? unknown
        : about.deployment === 'RETAIL_LOCAL' ? t('admin.about_deployment_local') : t('admin.about_deployment_cloud')) },
    ] },
    { title: t('admin.about_health'), rows: [
      { key: 'web', label: t('admin.about_web'), value: checked(about ? t('admin.about_ok') : t('admin.about_unreachable')), tone: waiting ? 'secondary' : about ? 'success' : 'danger' },
      { key: 'live', label: t('admin.about_live'), ...live },
      { key: 'database', label: t('admin.about_database'), value: checked(!about ? unknown : about.databaseOk ? t('admin.about_ok') : t('admin.about_unreachable')),
        tone: !about ? 'secondary' : about.databaseOk ? 'success' : 'danger' },
    ] },
    { title: t('admin.about_device'), rows: [
      { key: 'browser', label: t('admin.about_browser'), value: device?.browser ?? unknown },
      { key: 'screen', label: t('admin.about_window'), value: device?.screen ?? unknown },
      { key: 'time', label: t('admin.about_device_time'), value: device?.time ?? unknown },
    ] },
  ];

  const pageNote = version === 'CURRENT' ? t('admin.about_page_current')
    : version === 'OLD' ? t('admin.about_page_old', { time: builtAt(PAGE_BUILT_AT) })
    : t('admin.about_page_unknown');

  const copyAll = async () => {
    const lines = [t('admin.about_bms'), pageNote, ...sections.flatMap(({ title, rows }) => ['', title, ...rows.map((row) => `${row.label}: ${row.value}`)])];
    if (await copyTextToClipboard(lines.join('\n'))) message.success(t('admin_ui.en_copied_8e3df'));
    else message.error(t('admin_ui.en_copy_failed_bd5ac'));
  };

  const value = (row: Row): ReactNode => row.code
    ? <Typography.Text code>{row.value}</Typography.Text>
    : <Typography.Text type={row.tone}>{row.value}</Typography.Text>;

  return (
    <Modal open={open} title={t('admin.about_bms')} onCancel={onClose} centered footer={null} width={480}>
      <div data-about-page={waiting ? 'CHECKING' : version} aria-live="polite">
        {!waiting && (
          <Alert key={version} closable showIcon type={version === 'CURRENT' ? 'success' : version === 'OLD' ? 'warning' : 'info'} message={pageNote}
            description={version === 'OLD' && (
              <Button size="small" icon={<ReloadOutlined aria-hidden />} onClick={() => window.location.reload()}>{t('admin.about_reload')}</Button>
            )} />
        )}
      </div>
      {sections.map(({ title, rows }) => (
        <section key={title} aria-label={title} style={{ marginTop: 16, paddingTop: 12, borderTop: '1px solid var(--app-border)' }}>
          <Typography.Text strong>{title}</Typography.Text>
          <dl style={{ margin: '4px 0 0' }}>
            {rows.map((row) => (
              <div key={row.key} data-about-row={row.key} style={{ display: 'flex', justifyContent: 'space-between', gap: 16, padding: '4px 0' }}>
                <dt><Typography.Text type="secondary">{row.label}</Typography.Text></dt>
                <dd style={{ margin: 0, textAlign: 'right', overflowWrap: 'anywhere' }}>{value(row)}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      <Button block icon={<CopyOutlined aria-hidden />} disabled={waiting} onClick={copyAll} style={{ marginTop: 16 }}>
        {t('admin.about_copy_all')}
      </Button>
    </Modal>
  );
}
