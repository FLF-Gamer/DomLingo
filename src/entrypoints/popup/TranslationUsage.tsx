import { useEffect, useState } from 'react';
import { PROVIDER_PRESETS } from '../../providers/presets';
import {
  combineUsage,
  emptyUsage,
  loadTranslationUsage,
  readStoredTokenUsage,
  USAGE_STORAGE_KEY,
  type ProviderUsage,
  type UsageTotals,
} from '../../storage/translation-usage';

const exactCount = new Intl.NumberFormat('zh-CN');
const compactCount = new Intl.NumberFormat('zh-CN', {
  notation: 'compact',
  maximumSignificantDigits: 3,
});
const compactThreshold = 10_000;
const metrics = [
  ['total', '总计'],
  ['input', '输入'],
  ['output', '输出'],
] as const;

function formatCount(value: number) {
  return (value < compactThreshold ? exactCount : compactCount).format(value);
}

function UsageCount({ value, unit }: { value: number; unit: 'Token' | '次请求' }) {
  const text = formatCount(value);
  if (value < compactThreshold) return text;
  const full = `${exactCount.format(value)} ${unit}`;
  return (
    <data value={value} title={full} aria-description={full}>
      {text}
    </data>
  );
}

function RequestCoverage({ reported, requests }: { reported: number; requests: number }) {
  if (reported === 0 || reported >= requests) return null;
  const full = `${exactCount.format(reported)}/${exactCount.format(requests)} 次已返回`;
  if (requests < compactThreshold) return <small>{full}</small>;
  const covered = formatCount(reported);
  const count = formatCount(requests);
  return (
    <small title={full}>
      {covered === count
        ? `${formatCount(requests - reported)} 次未返回`
        : `${covered}/${count} 次已返回`}
    </small>
  );
}

function TokenMetrics({ label, data }: { label: string; data: UsageTotals }) {
  return (
    <dl className="token-metrics" aria-label={label}>
      {metrics.map(([key, name]) => {
        const { value, reported } = data[key];
        return (
          <div key={key}>
            <dt>{name}</dt>
            <dd>
              {reported ? <UsageCount value={value} unit="Token" /> : '未返回'}
              <RequestCoverage reported={reported} requests={data.requests} />
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

export function TranslationUsage() {
  const [data, setData] = useState<ProviderUsage>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let acceptInitialRead = true;
    const changed = (changes: Record<string, chrome.storage.StorageChange>) => {
      const change = changes[USAGE_STORAGE_KEY];
      if (!change) return;
      acceptInitialRead = false;
      setData(readStoredTokenUsage(change.newValue));
      setFailed(false);
    };
    chrome.storage.local.onChanged.addListener(changed);
    void loadTranslationUsage()
      .then((saved) => {
        if (acceptInitialRead) setData(saved);
      })
      .catch(() => {
        if (acceptInitialRead) setFailed(true);
      });
    return () => {
      acceptInitialRead = false;
      chrome.storage.local.onChanged.removeListener(changed);
    };
  }, []);
  const rows = PROVIDER_PRESETS.flatMap(({ id, label }) =>
    data?.[id] ? [{ id, label, data: data[id] }] : [],
  );
  const totals = rows.reduce((sum, row) => combineUsage(sum, row.data), emptyUsage());

  return (
    <section className="token-usage" aria-labelledby="usage-heading">
      <header className="token-usage-heading">
        <h2 id="usage-heading">Token 用量</h2>
        <span>
          本机累计
          {rows.length > 0 && (
            <>
              {' '}
              · <UsageCount value={totals.requests} unit="次请求" /> 次请求
            </>
          )}
        </span>
      </header>
      {failed ? (
        <p>无法读取本机用量。</p>
      ) : !data ? (
        <p>正在读取…</p>
      ) : rows.length === 0 ? (
        <p>还没有翻译请求。</p>
      ) : (
        <>
          <TokenMetrics label="累计 Token 用量" data={totals} />
          <details>
            <summary>按服务查看</summary>
            <ul className="token-providers">
              {rows.map((row) => (
                <li key={row.id}>
                  <div className="token-usage-heading">
                    <h3>{row.label}</h3>
                    <span>
                      <UsageCount value={row.data.requests} unit="次请求" /> 次请求
                    </span>
                  </div>
                  <TokenMetrics label={`${row.label} Token 用量`} data={row.data} />
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
    </section>
  );
}
