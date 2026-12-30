import { BRAND_NAME } from '@cindy/maker-shared/branding';
import type { SupportedLocale } from '../shared/locale.js';

export type EndpointManifestDialogLocale = SupportedLocale;

export type EndpointManifestFailureKind = 'network' | 'config';

export type EndpointManifestDialogChoice = 'retry' | 'offline' | 'exit';
export type EndpointManifestDialogAction = EndpointManifestDialogChoice | 'copy-diagnostics' | 'recover-stable';
export type EndpointManifestDialogCopyStatus = 'idle' | 'success' | 'failed';

export interface EndpointManifestDialogCopy {
  networkTitle: string;
  configTitle: string;
  networkBody: string;
  configBody: string;
  errorLine: string;
  diagnosticsHint: string;
  copyDiagnosticsButton: string;
  copiedHint: string;
  copyFailedHint: string;
  noSavedConfigurationHint: string;
  offlineHint: string;
  retryButton: string;
  offlineButton: string;
  recoverStableButton: string;
  quitButton: string;
}

export const ENDPOINT_MANIFEST_DIALOG_COPY: Record<
  EndpointManifestDialogLocale,
  EndpointManifestDialogCopy
> = {
  'zh-CN': {
    networkTitle: `${BRAND_NAME} 暂时无法连接`,
    configTitle: `${BRAND_NAME} 暂时无法启动`,
    networkBody:
      `启动时未能连接到客户端服务。请确认设备已联网，然后重新尝试启动。如果正在使用 Proxy 或公司网络，可以切换网络后再试。`,
    configBody: `${BRAND_NAME} 暂时无法完成启动。请稍后重新尝试；如果问题持续出现，请联系技术支持。`,
    errorLine: '错误信息：{{error}}',
    diagnosticsHint: '需要反馈时，可以复制诊断信息后粘贴给我们。',
    copyDiagnosticsButton: '复制诊断信息',
    copiedHint: '诊断信息已复制。请粘贴到反馈消息中。',
    copyFailedHint: '诊断信息未能复制，请重试。',
    noSavedConfigurationHint: '这台设备没有可用的历史配置，需要恢复连接后才能继续启动。',
    offlineHint:
      '也可以用上次成功获取的配置离线启动（获取于 {{savedAt}}），需要联网的功能会不可用。',
    retryButton: `重试启动 ${BRAND_NAME}`,
    offlineButton: '用上次配置启动',
    recoverStableButton: '恢复正式版',
    quitButton: `退出 ${BRAND_NAME}`,
  },
  'zh-TW': {
    networkTitle: `${BRAND_NAME} 暫時無法連線`,
    configTitle: `${BRAND_NAME} 暫時無法啟動`,
    networkBody:
      `啟動時無法連線到客戶端服務。請確認裝置已連線網路，然後再次嘗試啟動。如果正在使用 Proxy 或公司網路，可以切換網路後再試。`,
    configBody: `${BRAND_NAME} 暫時無法完成啟動。請稍後再試；如果問題持續發生，請聯絡技術支援。`,
    errorLine: '錯誤資訊：{{error}}',
    diagnosticsHint: '需要協助時，可以複製診斷資訊並貼到支援訊息中。',
    copyDiagnosticsButton: '複製診斷資訊',
    copiedHint: '診斷資訊已複製。請貼到支援訊息中。',
    copyFailedHint: '無法複製診斷資訊，請再試一次。',
    noSavedConfigurationHint: '此裝置沒有可用的歷史設定，必須恢復連線後才能繼續啟動。',
    offlineHint: '也可以使用上次成功取得的設定離線啟動（取得時間：{{savedAt}}），需要網路的功能將無法使用。',
    retryButton: `再次嘗試啟動 ${BRAND_NAME}`,
    offlineButton: '使用上次的設定',
    recoverStableButton: '恢復正式版',
    quitButton: `結束 ${BRAND_NAME}`,
  },
  en: {
    networkTitle: `${BRAND_NAME} Couldn't Connect`,
    configTitle: `${BRAND_NAME} Couldn't Start`,
    networkBody:
      `${BRAND_NAME} couldn't connect to its services during startup. Check that this device is online, then try starting again. If you're using a proxy or company network, try switching networks.`,
    configBody:
      `${BRAND_NAME} couldn't finish starting right now. Try again later. If the problem continues, contact support.`,
    errorLine: 'Error: {{error}}',
    diagnosticsHint: 'If you need help, copy the diagnostics into your support message.',
    copyDiagnosticsButton: 'Copy Diagnostics',
    copiedHint: 'Diagnostics copied. Paste them into your support message.',
    copyFailedHint: "Diagnostics couldn't be copied. Try again.",
    noSavedConfigurationHint:
      `This device has no saved configuration yet, so ${BRAND_NAME} needs to reconnect before it can start.`,
    offlineHint:
      `You can also start offline with the configuration ${BRAND_NAME} last fetched ({{savedAt}}). Features that need a network connection will be unavailable.`,
    retryButton: `Try Starting ${BRAND_NAME} Again`,
    offlineButton: 'Use Last Configuration',
    recoverStableButton: 'Restore Stable Version',
    quitButton: `Quit ${BRAND_NAME}`,
  },
  "id": {
    "networkTitle": `${BRAND_NAME} tidak dapat terhubung`,
    "configTitle": `${BRAND_NAME} tidak dapat dimulai`,
    "networkBody": `${BRAND_NAME} tidak bisa terhubung ke layanannya saat mulai. Pastikan perangkat ini online, lalu coba mulai lagi. Jika kamu memakai Proxy atau jaringan kantor, coba ganti jaringan.`,
    "configBody": `${BRAND_NAME} belum bisa selesai dimulai saat ini. Coba lagi nanti. Jika masalah berlanjut, hubungi dukungan.`,
    "errorLine": "Error: {{error}}",
    "diagnosticsHint": "Jika butuh bantuan, salin diagnostik ke pesan dukunganmu.",
    "copyDiagnosticsButton": "Salin diagnostik",
    "copiedHint": "Diagnostik disalin. Tempel ke pesan dukunganmu.",
    "copyFailedHint": "Diagnostik tidak dapat disalin. Coba lagi.",
    "noSavedConfigurationHint": `Perangkat ini belum punya konfigurasi tersimpan, jadi ${BRAND_NAME} perlu menyambung ulang sebelum bisa dimulai.`,
    "offlineHint": `Kamu juga bisa memulai offline dengan konfigurasi terakhir yang diambil ${BRAND_NAME} ({{savedAt}}). Fitur yang butuh jaringan tidak akan tersedia.`,
    "retryButton": `Coba mulai ${BRAND_NAME} lagi`,
    "offlineButton": "Pakai konfigurasi terakhir",
    "recoverStableButton": "Pulihkan versi stabil",
    "quitButton": `Keluar dari ${BRAND_NAME}`
  },
  ja: {
    networkTitle: `${BRAND_NAME} に一時的に接続できません`,
    configTitle: `${BRAND_NAME} を一時的に起動できません`,
    networkBody:
      `起動時に ${BRAND_NAME} のサービスへ接続できませんでした。デバイスがネットワークに接続されていることを確認して、もう一度起動してください。プロキシや社内ネットワークを使用している場合は、ネットワークを切り替えてお試しください。`,
    configBody:
      `${BRAND_NAME} の起動を完了できませんでした。時間をおいてもう一度お試しください。問題が続く場合は、サポートにお問い合わせください。`,
    errorLine: 'エラー情報: {{error}}',
    diagnosticsHint: 'サポートが必要な場合は、診断情報をコピーしてメッセージに貼り付けてください。',
    copyDiagnosticsButton: '診断情報をコピー',
    copiedHint: '診断情報をコピーしました。サポートへのメッセージに貼り付けてください。',
    copyFailedHint: '診断情報をコピーできませんでした。もう一度お試しください。',
    noSavedConfigurationHint:
      'このデバイスには利用できる保存済み設定がないため、接続が回復してから起動を続ける必要があります。',
    offlineHint:
      '前回取得できた設定でオフライン起動することもできます（取得日時: {{savedAt}}）。ネットワークが必要な機能は利用できません。',
    retryButton: `${BRAND_NAME} の起動を再試行`,
    offlineButton: '前回の設定で起動',
    recoverStableButton: '正式版に戻す',
    quitButton: `${BRAND_NAME} を終了`,
  },
  ko: {
    networkTitle: `${BRAND_NAME}에 일시적으로 연결할 수 없습니다`,
    configTitle: `${BRAND_NAME}를 일시적으로 시작할 수 없습니다`,
    networkBody:
      `시작하는 동안 ${BRAND_NAME} 서비스에 연결하지 못했습니다. 기기가 네트워크에 연결되어 있는지 확인한 후 다시 시작해 보세요. 프록시나 회사 네트워크를 사용 중이라면 다른 네트워크로 전환해 보세요.`,
    configBody:
      `지금은 ${BRAND_NAME} 시작을 완료할 수 없습니다. 잠시 후 다시 시도해 주세요. 문제가 계속되면 지원팀에 문의해 주세요.`,
    errorLine: '오류 정보: {{error}}',
    diagnosticsHint: '도움이 필요하면 진단 정보를 복사해 지원 메시지에 붙여 넣어 주세요.',
    copyDiagnosticsButton: '진단 정보 복사',
    copiedHint: '진단 정보를 복사했습니다. 지원 메시지에 붙여 넣어 주세요.',
    copyFailedHint: '진단 정보를 복사하지 못했습니다. 다시 시도해 주세요.',
    noSavedConfigurationHint:
      '이 기기에는 사용할 수 있는 저장된 설정이 없어 연결이 복구된 후에 시작할 수 있습니다.',
    offlineHint:
      '마지막으로 가져온 설정으로 오프라인 시작할 수도 있습니다({{savedAt}} 기준). 네트워크가 필요한 기능은 사용할 수 없습니다.',
    retryButton: `${BRAND_NAME} 시작 다시 시도`,
    offlineButton: '지난 설정으로 시작',
    recoverStableButton: '정식 버전으로 복구',
    quitButton: `${BRAND_NAME} 종료`,
  },

  "es": {
    "networkTitle": `${BRAND_NAME} no se pudo conectar`,
    "configTitle": `${BRAND_NAME} no pudo iniciar`,
    "networkBody": `${BRAND_NAME} no pudo conectarse a sus servicios durante el inicio. Revisa la conexión de este dispositivo y vuelve a iniciarlo. Si usas un proxy o una red empresarial, prueba con otra red.`,
    "configBody": `${BRAND_NAME} no pudo completar el inicio. Inténtalo más tarde. Si el problema continúa, contacta con soporte.`,
    "errorLine": "Error: {{error}}",
    "diagnosticsHint": "Si necesitas ayuda, copia los diagnósticos en tu mensaje de soporte.",
    "copyDiagnosticsButton": "Copiar diagnóstico",
    "copiedHint": "Se copiaron los diagnósticos. Pégalos en tu mensaje de soporte.",
    "copyFailedHint": "No se pudieron copiar los datos de diagnóstico. Vuelve a intentarlo.",
    "noSavedConfigurationHint": `Este dispositivo aún no tiene una configuración guardada. ${BRAND_NAME} necesita volver a conectarse para iniciar.`,
    "offlineHint": `También puedes iniciar sin conexión con la última configuración que ${BRAND_NAME} obtuvo ({{savedAt}}). Las funciones que requieren conexión no estarán disponibles.`,
    "retryButton": `Reintentar inicio de ${BRAND_NAME}`,
    "offlineButton": "Usar la última configuración",
    "recoverStableButton": "Restaurar la versión estable",
    "quitButton": `Salir de ${BRAND_NAME}`
  },
  "fr": {
    "networkTitle": `${BRAND_NAME} n’a pas pu se connecter`,
    "configTitle": `${BRAND_NAME} n’a pas pu démarrer`,
    "networkBody": `${BRAND_NAME} n’a pas pu se connecter à ses services au démarrage. Vérifiez que cet appareil est en ligne, puis relancez. Si vous utilisez un proxy ou un réseau d’entreprise, essayez de changer de réseau.`,
    "configBody": `${BRAND_NAME} n’a pas pu terminer son démarrage pour le moment. Réessayez plus tard. Si le problème persiste, contactez l’assistance.`,
    "errorLine": "Erreur : {{error}}",
    "diagnosticsHint": "Si vous avez besoin d’aide, copiez les diagnostics dans votre message à l’assistance.",
    "copyDiagnosticsButton": "Copier les diagnostics",
    "copiedHint": "Diagnostics copiés. Collez-les dans votre message à l’assistance.",
    "copyFailedHint": "Impossible de copier les diagnostics. Réessayez.",
    "noSavedConfigurationHint": `Cet appareil n’a encore aucune configuration enregistrée : ${BRAND_NAME} doit se reconnecter avant de pouvoir démarrer.`,
    "offlineHint": `Vous pouvez aussi démarrer hors ligne avec la dernière configuration récupérée par ${BRAND_NAME} ({{savedAt}}). Les fonctionnalités qui nécessitent une connexion réseau seront indisponibles.`,
    "retryButton": `Relancer ${BRAND_NAME}`,
    "offlineButton": "Utiliser la dernière configuration",
    "recoverStableButton": "Rétablir la version stable",
    "quitButton": `Quitter ${BRAND_NAME}`
  },
  "de": {
    "networkTitle": `${BRAND_NAME} konnte keine Verbindung herstellen`,
    "configTitle": `${BRAND_NAME} konnte nicht gestartet werden`,
    "networkBody": `${BRAND_NAME} konnte beim Start keine Verbindung zu seinen Diensten herstellen. Prüfe, ob dieses Gerät online ist, und starte ${BRAND_NAME} erneut. Wenn du einen Proxy oder ein Unternehmensnetzwerk verwendest, versuche es mit einem anderen Netzwerk.`,
    "configBody": `${BRAND_NAME} konnte gerade nicht vollständig starten. Versuche es später erneut. Wende dich an den Support, falls das Problem weiterhin besteht.`,
    "errorLine": "Fehler: {{error}}",
    "diagnosticsHint": "Wenn du Hilfe benötigst, kopiere die Diagnosedaten in deine Nachricht an den Support.",
    "copyDiagnosticsButton": "Diagnosedaten kopieren",
    "copiedHint": "Diagnosedaten kopiert. Füge sie in deine Nachricht an den Support ein.",
    "copyFailedHint": "Die Diagnosedaten konnten nicht kopiert werden. Versuche es erneut.",
    "noSavedConfigurationHint": `Dieses Gerät hat noch keine gespeicherte Konfiguration, daher muss ${BRAND_NAME} erneut eine Verbindung herstellen, bevor es gestartet werden kann.`,
    "offlineHint": `Du kannst auch mit ${BRAND_NAME}s zuletzt abgerufener Konfiguration ({{savedAt}}) offline starten. Funktionen mit Netzwerkzugriff sind dann nicht verfügbar.`,
    "retryButton": `${BRAND_NAME} erneut starten`,
    "offlineButton": "Letzte Konfiguration verwenden",
    "recoverStableButton": "Stabile Version wiederherstellen",
    "quitButton": `${BRAND_NAME} beenden`
  },
  "pt-PT": {
    "networkTitle": `Não foi possível ligar a ${BRAND_NAME}`,
    "configTitle": `Não foi possível iniciar a ${BRAND_NAME}`,
    "networkBody": `A ${BRAND_NAME} não conseguiu ligar-se aos seus serviços ao iniciar. Verifique se este dispositivo está ligado à Internet e tente iniciar novamente. Se utilizar um proxy ou uma rede da empresa, experimente outra rede.`,
    "configBody": `Não foi possível concluir o arranque da ${BRAND_NAME}. Tente novamente mais tarde. Se o problema persistir, contacte o suporte.`,
    "errorLine": "Erro: {{error}}",
    "diagnosticsHint": "Se precisar de ajuda, copie os dados de diagnóstico para a mensagem enviada ao suporte.",
    "copyDiagnosticsButton": "Copiar dados de diagnóstico",
    "copiedHint": "Dados de diagnóstico copiados. Cole-os na mensagem para o suporte.",
    "copyFailedHint": "Não foi possível copiar os dados de diagnóstico. Tente novamente.",
    "noSavedConfigurationHint": `Este dispositivo ainda não tem uma configuração guardada. A ${BRAND_NAME} tem de voltar a ligar-se para poder iniciar.`,
    "offlineHint": `Também pode iniciar sem ligação à Internet com a última configuração obtida pela ${BRAND_NAME} ({{savedAt}}). As funcionalidades que precisam de rede ficarão indisponíveis.`,
    "retryButton": `Tentar iniciar a ${BRAND_NAME} novamente`,
    "offlineButton": "Utilizar a última configuração",
    "recoverStableButton": "Restaurar a versão estável",
    "quitButton": `Sair de ${BRAND_NAME}`
  },
  "pt-BR": {
    "networkTitle": `Não foi possível conectar a ${BRAND_NAME}`,
    "configTitle": `Não foi possível iniciar a ${BRAND_NAME}`,
    "networkBody": `A ${BRAND_NAME} não conseguiu se conectar aos serviços ao iniciar. Verifique se este dispositivo está conectado à Internet e tente iniciar novamente. Se usar um proxy ou uma rede da empresa, tente outra rede.`,
    "configBody": `Não foi possível concluir a inicialização da ${BRAND_NAME}. Tente novamente mais tarde. Se o problema persistir, entre em contato com o suporte.`,
    "errorLine": "Erro: {{error}}",
    "diagnosticsHint": "Se precisar de ajuda, copie os dados de diagnóstico para a mensagem enviada ao suporte.",
    "copyDiagnosticsButton": "Copiar dados de diagnóstico",
    "copiedHint": "Dados de diagnóstico copiados. Cole-os na mensagem para o suporte.",
    "copyFailedHint": "Não foi possível copiar os dados de diagnóstico. Tente novamente.",
    "noSavedConfigurationHint": `Este dispositivo ainda não tem uma configuração salva. A ${BRAND_NAME} precisa se reconectar para poder iniciar.`,
    "offlineHint": `Você também pode iniciar sem conexão com a Internet usando a última configuração obtida pela ${BRAND_NAME} ({{savedAt}}). Os recursos que precisam de rede ficarão indisponíveis.`,
    "retryButton": `Tentar iniciar a ${BRAND_NAME} novamente`,
    "offlineButton": "Usar a última configuração",
    "recoverStableButton": "Restaurar a versão estável",
    "quitButton": `Sair de ${BRAND_NAME}`
  },
  'zh-Hant-x-lzh': {
    networkTitle: `${BRAND_NAME} 暫不能連線`,
    configTitle: `${BRAND_NAME} 暫不能啟`,
    networkBody:
      `啟動之際，未能連上客戶端服務。請察裝置已連網否，而後再啟之。若方用 Proxy 或公司網路，可換網再試。`,
    configBody: `${BRAND_NAME} 暫不能啟動竟。請稍後再試；若此患不止，請聯絡技術支援。`,
    errorLine: '謬誤：{{error}}',
    diagnosticsHint: '若需援手，可錄診斷資訊，貼於求援之訊中。',
    copyDiagnosticsButton: '錄診斷資訊',
    copiedHint: '診斷資訊已錄。請貼於求援之訊中。',
    copyFailedHint: '診斷資訊未能錄之，請再試。',
    noSavedConfigurationHint: '此裝置無可用之舊設，須復連線，方能續啟。',
    offlineHint: '亦可用上回所得之設離線而啟（所得之時：{{savedAt}}），需網路之功能將不可用。',
    retryButton: `再啟 ${BRAND_NAME}`,
    offlineButton: '用上回之設',
    recoverStableButton: '復正式版',
    quitButton: `退 ${BRAND_NAME}`,
  },
  'zh-Hans-x-lzh': {
    networkTitle: `${BRAND_NAME} 暂不能连接`,
    configTitle: `${BRAND_NAME} 暂不能启`,
    networkBody:
      `启动之际，未能连上客户端服务。请察设备已连网否，而后再启之。若方用 Proxy 或公司网络，可换网再试。`,
    configBody: `${BRAND_NAME} 暂不能启动竟。请稍后再试；若此患不止，请联系技术支持。`,
    errorLine: '谬误：{{error}}',
    diagnosticsHint: '若需援手，可录诊断信息，贴于求援之讯中。',
    copyDiagnosticsButton: '录诊断信息',
    copiedHint: '诊断信息已录。请贴于求援之讯中。',
    copyFailedHint: '诊断信息未能录之，请再试。',
    noSavedConfigurationHint: '此设备无可用之旧设，须复连接，方能续启。',
    offlineHint: '亦可用上回所得之设离线而启（所得之时：{{savedAt}}），需网络之功能将不可用。',
    retryButton: `再启 ${BRAND_NAME}`,
    offlineButton: '用上回之设',
    recoverStableButton: '复正式版',
    quitButton: `退 ${BRAND_NAME}`,
  },
};

export interface EndpointManifestDialogInput {
  locale: EndpointManifestDialogLocale;
  kind: EndpointManifestFailureKind;
  reason: string;
  source?: string;
  diagnosis?: string | null;
  logPath?: string | null;
  copyStatus?: EndpointManifestDialogCopyStatus;
  offlineSavedAt?: string | null;
  recoveryAvailable?: boolean;
}

export interface EndpointManifestDialogContent {
  message: string;
  detail: string;
  buttons: string[];
  defaultId: number;
  cancelId: number;
  choices: EndpointManifestDialogAction[];
  diagnosticsText: string;
}

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) =>
    key in values ? values[key] : match,
  );
}

export function formatEndpointManifestVisibleError(reason: string): string {
  return reason.startsWith('fetch-failed:') ? reason.slice('fetch-failed:'.length) : reason;
}

export function buildEndpointManifestDiagnosticsText(
  input: Pick<EndpointManifestDialogInput, 'kind' | 'reason' | 'source' | 'diagnosis' | 'logPath'>,
): string {
  return [
    `${BRAND_NAME} startup diagnostics`,
    `kind=${input.kind}`,
    `reason=${input.reason}`,
    `source=${input.source ?? 'n/a'}`,
    `diagnosis=${input.diagnosis ?? 'n/a'}`,
    `logPath=${input.logPath ?? 'n/a'}`,
  ].join('\n');
}

export function buildEndpointManifestDialogContent(
  input: EndpointManifestDialogInput,
): EndpointManifestDialogContent {
  const copy = ENDPOINT_MANIFEST_DIALOG_COPY[input.locale];
  const offlineAvailable = input.kind === 'network' && Boolean(input.offlineSavedAt);

  const lines = [input.kind === 'network' ? copy.networkBody : copy.configBody];
  if (input.kind === 'network' && !offlineAvailable) {
    lines.push('', copy.noSavedConfigurationHint);
  }
  lines.push(
    '',
    fill(copy.errorLine, { error: formatEndpointManifestVisibleError(input.reason) }),
    copy.diagnosticsHint,
  );
  if (input.copyStatus === 'success') {
    lines.push('', copy.copiedHint);
  } else if (input.copyStatus === 'failed') {
    lines.push('', copy.copyFailedHint);
  }
  if (offlineAvailable) {
    lines.push('', fill(copy.offlineHint, { savedAt: input.offlineSavedAt ?? '' }));
  }

  const buttons = [copy.retryButton, copy.copyDiagnosticsButton];
  const choices: EndpointManifestDialogAction[] = ['retry', 'copy-diagnostics'];
  if (offlineAvailable) {
    buttons.push(copy.offlineButton);
    choices.push('offline');
  }
  if (input.recoveryAvailable) {
    buttons.push(copy.recoverStableButton);
    choices.push('recover-stable');
  }
  buttons.push(copy.quitButton);
  choices.push('exit');

  return {
    message: input.kind === 'network' ? copy.networkTitle : copy.configTitle,
    detail: lines.join('\n'),
    buttons,
    defaultId: 0,
    cancelId: buttons.length - 1,
    choices,
    diagnosticsText: buildEndpointManifestDiagnosticsText(input),
  };
}
