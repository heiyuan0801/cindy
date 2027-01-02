import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { connect } from 'node:http2';
import type { PushBinding } from './pushStore';

export interface PushNotice {
  category: 'session-done' | 'session-error' | 'session-needs-reply';
  sessionId: string;
  deviceId: string;
}

export type DeliveryResult = 'sent' | 'invalid' | 'retry' | 'failed';

export interface PushDelivery {
  configured(platform: PushBinding['platform'], apnsEnv?: PushBinding['apnsEnv']): boolean;
  send(binding: PushBinding, notice: PushNotice): Promise<DeliveryResult>;
}

const providers = {
  production: 'https://api.push.apple.com',
  sandbox: 'https://api.sandbox.push.apple.com',
};
const oauth = 'https://oauth2.googleapis.com/token';
const messages = {
  zh: { 'session-done': '任务已完成', 'session-error': '任务未能完成', 'session-needs-reply': '任务需要你确认' },
  en: { 'session-done': 'Task completed', 'session-error': 'Task could not finish', 'session-needs-reply': 'A task needs your attention' },
};

export function notificationText(locale: PushBinding['locale'], category: PushNotice['category']) {
  return messages[locale][category];
}

export function notificationPayload(binding: PushBinding, notice: PushNotice) {
  const body = notificationText(binding.locale, notice.category);
  const data = {
    deepLink: '/sessions/' + encodeURIComponent(notice.sessionId) + '?deviceId=' + encodeURIComponent(notice.deviceId),
    category: notice.category, sessionId: notice.sessionId, deviceId: notice.deviceId,
    ...(binding.openmoScope ? { openmoScope: binding.openmoScope } : {}),
  };
  if (binding.platform === 'ios') {
    return { aps: { alert: { title: 'OpenMo', body }, sound: 'default' }, ...data };
  }
  return { message: {
    token: binding.token, notification: { title: 'OpenMo', body }, android: { priority: 'HIGH', ttl: '300s' }, data,
  } };
}

export function providerResult(status: number, raw: string, platform: PushBinding['platform']): DeliveryResult {
  if (status === 200) return 'sent';
  if (status === 429 || status >= 500) return 'retry';
  if (platform === 'ios' && status === 410) return 'invalid';
  try {
    const data = JSON.parse(raw);
    if (platform === 'ios') {
      if (['BadDeviceToken', 'Unregistered', 'DeviceTokenNotForTopic'].includes(data.reason)) return 'invalid';
    } else if (Array.isArray(data.error?.details)) {
      for (const detail of data.error.details) {
        if (detail?.['@type'] === 'type.googleapis.com/google.firebase.fcm.v1.FcmError'
          && ['UNREGISTERED', 'INVALID_ARGUMENT'].includes(detail.errorCode)) return 'invalid';
        if (detail?.fieldViolations?.some((v: { field?: string }) => v.field === 'message.token')) return 'invalid';
      }
    }
  } catch {}
  return 'failed';
}

function jwt(header: object, claims: object, key: KeyObject) {
  const unsigned = [header, claims].map(part => Buffer.from(JSON.stringify(part)).toString('base64url')).join('.');
  const signature = sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' });
  return unsigned + '.' + signature.toString('base64url');
}

function cached(create: () => Promise<{ token: string; lifetime: number }>) {
  let active: { token: string; until: number } | undefined;
  let pending: Promise<string> | undefined;
  return () => {
    if (active && active.until > Date.now()) return Promise.resolve(active.token);
    pending ??= create().then(({ token, lifetime }) => {
      active = { token, until: Date.now() + Math.min(3000, lifetime - 60) * 1000 };
      return token;
    }).finally(() => { pending = undefined; });
    return pending;
  };
}

function read(env: NodeJS.ProcessEnv, key: string) {
  const file = env[key + '_FILE'];
  return (file ? readFileSync(file, 'utf8') : env[key] ?? '').trim();
}

type Send = PushDelivery['send'];

function apple(env: NodeJS.ProcessEnv): Send | undefined {
  const kid = env.OPENMO_APNS_KEY_ID;
  const team = env.OPENMO_APNS_TEAM_ID;
  const pem = read(env, 'OPENMO_APNS_PRIVATE_KEY_P8');
  const topic = env.OPENMO_APNS_TOPIC || 'dev.openmo.mobile';
  if (!kid && !team && !pem) return;
  if (!kid || !team || !/^[A-Z0-9]{10}$/.test(kid) || !/^[A-Z0-9]{10}$/.test(team) || topic !== 'dev.openmo.mobile') {
    throw new Error('Invalid APNs configuration');
  }
  const key = createPrivateKey(pem.replace(/\\n/g, '\n'));
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error('Invalid APNs key');
  const access = cached(async () => ({
    token: jwt({ alg: 'ES256', kid }, { iss: team, iat: Math.floor(Date.now() / 1000) }, key), lifetime: 3600,
  }));
  return async (binding, notice) => {
    const bearer = await access();
    return new Promise<DeliveryResult>(resolve => {
      const client = connect(providers[binding.apnsEnv ?? 'production']);
      const timer = setTimeout(() => finish('retry'), 8000);
      function finish(result: DeliveryResult) {
        clearTimeout(timer);
        client.destroy();
        resolve(result);
      }
      client.on('error', () => finish('retry'));
      const stream = client.request({
        ':method': 'POST', ':path': '/3/device/' + binding.token,
        'apns-topic': topic, 'apns-push-type': 'alert', 'apns-priority': '10',
        'apns-expiration': String(Math.floor(Date.now() / 1000) + 300),
        authorization: 'bearer ' + bearer, 'content-type': 'application/json',
      });
      let status = 0;
      let raw = '';
      stream.setEncoding('utf8');
      stream.on('response', headers => { status = Number(headers[':status']); });
      stream.on('data', part => { if (raw.length < 4096) raw += part; });
      stream.on('error', () => finish('retry'));
      stream.on('end', () => finish(providerResult(status, raw, 'ios')));
      stream.end(JSON.stringify(notificationPayload(binding, notice)));
    });
  };
}

function firebase(env: NodeJS.ProcessEnv): Send | undefined {
  const json = read(env, 'OPENMO_FCM_SERVICE_ACCOUNT_JSON');
  const project = env.OPENMO_FCM_PROJECT_ID;
  if (!json && !project) return;
  const account = JSON.parse(json);
  if (!project || !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project) || project !== account.project_id ||
    account.type !== 'service_account' || typeof account.client_email !== 'string' || !account.client_email.endsWith('.gserviceaccount.com')) {
    throw new Error('Invalid FCM project');
  }
  const key = createPrivateKey(account.private_key);
  if (key.asymmetricKeyType !== 'rsa') throw new Error('Invalid FCM signing key');
  const access = cached(async () => {
    const iat = Math.floor(Date.now() / 1000);
    const assertion = jwt({ alg: 'RS256', typ: 'JWT' }, {
      iat, exp: iat + 3600, iss: account.client_email, aud: oauth, scope: 'https://www.googleapis.com/auth/firebase.messaging',
    }, key);
    const res = await fetch(oauth, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    });
    if (!res.ok) { await res.body?.cancel(); throw new Error('FCM authorization failed'); }
    const data = await res.json() as { access_token?: unknown; expires_in?: unknown };
    if (!data.access_token || typeof data.access_token !== 'string' || typeof data.expires_in !== 'number') {
      throw new Error('Invalid FCM authorization');
    }
    return { token: data.access_token, lifetime: data.expires_in };
  });
  return async (binding, notice) => {
    const bearer = await access();
    const res = await fetch('https://fcm.googleapis.com/v1/projects/' + project + '/messages:send', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { Authorization: 'Bearer ' + bearer, 'Content-Type': 'application/json' },
      body: JSON.stringify(notificationPayload(binding, notice)),
    });
    return providerResult(res.status, await res.text(), 'android');
  };
}

export function createPushDelivery(env: NodeJS.ProcessEnv, invalid: (provider: string) => void): PushDelivery {
  let ios: Send | undefined;
  let android: Send | undefined;
  const scope = env.OPENMO_APNS_ENVIRONMENT;
  try {
    if (scope !== undefined && scope !== 'production' && scope !== 'sandbox') throw new Error('Invalid APNs environment');
    ios = apple(env);
  } catch { invalid('apns'); }
  try { android = firebase(env); } catch { invalid('fcm'); }
  const configured: PushDelivery['configured'] = (platform, apnsEnv) => platform === 'ios'
    ? !!ios && (!scope || !apnsEnv || apnsEnv === scope)
    : !!android;
  return {
    configured,
    async send(binding, notice) {
      if (!configured(binding.platform, binding.apnsEnv ?? 'production')) return 'failed';
      const send = binding.platform === 'ios' ? ios : android;
      return send ? send(binding, notice) : 'failed';
    },
  };
}
