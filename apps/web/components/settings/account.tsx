'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatCsvRow, parseCsv } from '@kitchen-table/domain';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { api, unwrap } from '../../lib/api';
import { useErrorText } from '../../lib/hooks';
import { logout as performLogout } from '../../lib/logout';
import { useOwnerFilter } from '../../lib/owner-filter-context';
import { useInvalidateData } from '../../lib/queries';
import type { ImportReport, OwnerRef } from '../../lib/types';
import { OwnerSelect, useWritableOwners } from '../owner-select';
import { Button } from '../ui/button';
import { ErrorText, Field } from '../ui/field';
import { Input, Select } from '../ui/input';
import { Section } from './profile';

export function PasswordSection() {
  const t = useTranslations('settings');
  const errorText = useErrorText();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const methods = useQuery({
    queryKey: ['auth-methods'],
    queryFn: () => unwrap(api.GET('/api/v1/auth/methods')),
  });

  const change = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/api/v1/auth/password', {
          body: { currentPassword: current, newPassword: next },
        }),
      ),
    onSuccess: () => {
      setCurrent('');
      setNext('');
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    change.mutate();
  };

  if (!methods.data?.hasPassword) {
    return methods.isError ? <ErrorText message={errorText(methods.error)} /> : null;
  }

  return (
    <Section title={t('password')}>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <Field label={t('currentPassword')}>
          <Input
            type="password"
            autoComplete="current-password"
            required
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
        </Field>
        <Field label={t('newPassword')}>
          <Input
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
        </Field>
        <ErrorText message={errorText(change.error)} />
        {change.isSuccess && (
          <p role="status" className="text-sm text-muted-foreground">
            {t('passwordChanged')}
          </p>
        )}
        <Button type="submit" disabled={change.isPending} className="self-end">
          {t('changePassword')}
        </Button>
      </form>
    </Section>
  );
}

export function SessionSection() {
  const t = useTranslations('settings');
  const errorText = useErrorText();
  const router = useRouter();
  const client = useQueryClient();

  const logout = useMutation({
    mutationFn: performLogout,
    onSuccess: (url) => {
      client.clear();
      if (url) window.location.assign(url);
      else router.push('/login');
    },
  });

  return (
    <Section title={t('session')}>
      <Button variant="outline" onClick={() => logout.mutate()} className="self-start">
        {t('logout')}
      </Button>
      <ErrorText message={errorText(logout.error)} />
    </Section>
  );
}

export function ExportSection() {
  const t = useTranslations('settings');
  const { param } = useOwnerFilter();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const query = new URLSearchParams();
  if (from) query.set('from', from);
  if (to) query.set('to', to);
  if (param !== undefined) query.set('owners', param);
  const qs = query.toString();
  const href = `/api/v1/transactions/export.csv${qs ? `?${qs}` : ''}`;
  return (
    <Section title={t('export')}>
      <p className="text-sm text-muted-foreground">{t('exportHint')}</p>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('exportFrom')}>
          <Input
            type="date"
            value={from}
            max={to || undefined}
            onChange={(e) => setFrom(e.target.value)}
          />
        </Field>
        <Field label={t('exportTo')}>
          <Input
            type="date"
            value={to}
            min={from || undefined}
            onChange={(e) => setTo(e.target.value)}
          />
        </Field>
      </div>
      <a
        href={href}
        download
        className="inline-flex h-10 items-center self-start rounded-md border border-border px-4 text-sm font-medium hover:bg-muted"
      >
        {t('exportCsv')}
      </a>
    </Section>
  );
}

const MAX_ERRORS_SHOWN = 20;

/** The original header plus the records of the rows that failed, to fix and import again. */
function failedRowsCsv(csv: string, failed: ImportReport['failed']): string {
  const records = parseCsv(csv);
  const lines = [formatCsvRow(records[0] ?? [])];
  for (const f of failed) {
    const record = records[f.row - 1];
    if (record) lines.push(formatCsvRow(record));
  }
  return `${lines.join('\r\n')}\r\n`;
}

function downloadText(text: string, filename: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function ImportSection() {
  const t = useTranslations('settings');
  const errorText = useErrorText();
  const invalidate = useInvalidateData();
  const owners = useWritableOwners();
  const [file, setFile] = useState<File | null>(null);
  const [owner, setOwner] = useState<OwnerRef | null>(null);
  const [duplicates, setDuplicates] = useState<'skip' | 'import'>('skip');
  const [result, setResult] = useState<{ report: ImportReport; csv: string } | null>(null);
  const target = owner ?? owners[0];

  const run = useMutation({
    mutationFn: async (dryRun: boolean) => {
      const csv = await file!.text();
      const request = {
        params: {
          query: { ownerType: target?.ownerType, ownerId: target?.ownerId, duplicates },
        },
        body: csv,
        bodySerializer: (body: string) => body,
        headers: { 'Content-Type': 'text/csv' },
      };
      const report = await unwrap(
        dryRun
          ? api.POST('/api/v1/transactions/import/preview', request)
          : api.POST('/api/v1/transactions/import', request),
      );
      return { report, csv };
    },
    onSuccess: (data, dryRun) => {
      setResult(data);
      // Accounts, categories and currencies may have been created too.
      if (!dryRun) void invalidate();
    },
  });

  const report = result?.report;
  const key = report?.dryRun ? 'importPreviewResult' : 'importResult';
  return (
    <Section title={t('import')}>
      <p className="text-sm text-muted-foreground">{t('importHint')}</p>
      <Field label={t('importFile')}>
        <Input
          type="file"
          accept=".csv,text/csv"
          className="cursor-pointer py-0 pl-0 text-muted-foreground file:mr-3 file:h-full file:cursor-pointer file:border-0 file:border-r file:border-border file:bg-muted file:px-4 file:text-sm file:font-medium file:text-foreground hover:file:opacity-80"
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            setResult(null);
            run.reset();
          }}
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        {target && owners.length > 1 && (
          <OwnerSelect
            owners={owners}
            value={target}
            onChange={setOwner}
            label={t('importOwner')}
          />
        )}
        <Field label={t('importDuplicates')}>
          <Select
            value={duplicates}
            onChange={(e) => setDuplicates(e.target.value as 'skip' | 'import')}
          >
            <option value="skip">{t('importSkip')}</option>
            <option value="import">{t('importAnyway')}</option>
          </Select>
        </Field>
      </div>
      <ErrorText message={errorText(run.error)} />
      <div className="flex gap-2 self-end">
        <Button
          variant="outline"
          disabled={!file || run.isPending}
          onClick={() => run.mutate(true)}
        >
          {t('importPreview')}
        </Button>
        <Button disabled={!file || run.isPending} onClick={() => run.mutate(false)}>
          {t('importRun')}
        </Button>
      </div>
      {report && (
        <div role="status" className="flex flex-col gap-2 text-sm">
          <p>
            {t(key, {
              created: report.created,
              skipped: report.skipped,
              failed: report.failed.length,
            })}
          </p>
          <p className="text-muted-foreground">
            {t('importEntities', {
              accounts: report.entities.accounts.length,
              categories: report.entities.categories.length,
              currencies: report.entities.currencies.length,
              tags: report.entities.tags.length,
            })}
          </p>
          {report.failed.length > 0 && (
            <>
              <ul className="list-disc pl-5">
                {report.failed.slice(0, MAX_ERRORS_SHOWN).map((f) => (
                  <li key={f.row}>
                    {t('importRow', { row: f.row })}: {f.message}
                  </li>
                ))}
              </ul>
              {report.failed.length > MAX_ERRORS_SHOWN && (
                <p className="text-muted-foreground">
                  {t('importMore', { count: report.failed.length - MAX_ERRORS_SHOWN })}
                </p>
              )}
              <Button
                variant="outline"
                className="self-start"
                onClick={() =>
                  downloadText(failedRowsCsv(result?.csv ?? '', report.failed), 'failed-rows.csv')
                }
              >
                {t('importDownloadFailed')}
              </Button>
            </>
          )}
        </div>
      )}
    </Section>
  );
}
