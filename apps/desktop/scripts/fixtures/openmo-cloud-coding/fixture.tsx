import { BUNDLED_CATALOG } from '@cindy/model-providers';
import { AddProviderWizard } from '../../../src/renderer/components/settings/AddProviderWizard';
import { AppFrame, mountPage, subscription } from '../../ui-page/harness';
import { AddRemoteProjectDialog } from '../../../src/renderer/components/new-chat/AddRemoteProjectDialog';
import { OpenMoCodespaces } from '../../../src/renderer/components/settings/OpenMoCodespaces';
import { OpenMoCodingTools } from '../../../src/renderer/components/settings/OpenMoCodingTools';
import { RemoteSection } from '../../../src/renderer/components/settings/RemoteSection';

void mountPage({
  host: {
    maker: {
      listProviderPresets: async () => ({ presets: BUNDLED_CATALOG.presets ?? [] }),
      localModelList: async () => ({ status: { kind: 'absent', appInstalled: false }, models: [], memoryGb: 0 }),
      scanLocalCli: async () => ({ detections: [] }),
      onProviderOAuthProgress: subscription('providerOAuthProgress'),
      onProvidersChanged: subscription('providersChanged'),
      localModelStatus: async () => ({ runtime: 'ollama', kind: 'absent', appInstalled: false, canInstallRuntime: true }),
      onLocalModelInstallProgress: subscription('localModelInstallProgress'),
      onLocalModelStatus: subscription('localModelStatus'),
    },
    pluginMarket: { officialModelPlugins: async () => ({ items: [], officialIds: [], totalOfficial: 0, nextCursor: null }) },
    ghosts: { listSync: () => ({ ghosts: [] }), onChanged: subscription('ghosts') },
    remoteSsh: {
      onStatusChanged: subscription('sshStatus'),
      list: async () => ({ hosts: [{ status: 'ready', config: {
        id: 'build-box', user: 'dev', hostname: 'build.example.test', port: 22,
      } }] }),
      codespaces: async () => [
        { name: 'river-blue-12', state: 'Available', repository: 'demo/notes' },
        { name: 'quiet-tree-17', state: 'Shutdown', repository: 'demo/service' },
      ],
      listRemoteDir: async () => ({ resolvedPath: '/home/dev', parent: '/home',
        entries: [{ name: 'projects', kind: 'dir' }, { name: 'workspace', kind: 'dir' }] }),
      statRemotePath: async () => ({ kind: 'dir', resolvedPath: '/home/dev/projects' }),
      cloneRepo: async () => ({ resolvedPath: '/home/dev/projects/notes' }),
    },
  },
  route: '/settings?tab=providers',
  render: ctx => ctx.case === 'ssh-guide'
    ? <main className="h-full overflow-auto p-4" data-ui-page-subject>
        <RemoteSection showTitle={false} />
      </main>
    : ctx.case === 'provider'
    ? <AddProviderWizard providers={[]} showOfficialModelPlugins onClose={() => {}} onDone={() => {}} onOpenCustomForm={() => {}} />
    : ctx.case === 'clone'
    ? <AddRemoteProjectDialog open onOpenChange={() => {}} onProjectAdded={target => {
      document.body.dataset.selected = target.path;
    }} />
    : <AppFrame header={false}>
        <div className="mx-auto w-full max-w-xl space-y-4 p-5">
          <OpenMoCodespaces existing={[]} refresh={async () => {}} />
          <div className="rounded-xl border border-[var(--border-default)] p-2">
            <OpenMoCodingTools query="" onClose={() => {}} />
          </div>
        </div>
      </AppFrame>,
});
