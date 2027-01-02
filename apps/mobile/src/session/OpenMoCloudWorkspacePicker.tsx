import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, Pressable, StyleSheet, TextInput, View, useWindowDimensions } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowUp, ArrowRight, Cloud, Folder, RefreshCw, Server } from 'lucide-react-native';
import { isCloudDirectory, type CloudWorkspaceHost } from '@cindy/device-link';
import { Text } from '@/components/AppText';
import { useTheme, iconSize, lineHeight, spacing, typeScale, radius } from '@/theme';
import { SheetModal } from './SheetModal';
import { SheetSurface } from './SheetSurface';
import { NewTaskSelectionRow } from './NewTaskSelectionRow';
import { NewSessionSelector } from './NewSessionSelector';
import { computeContextSheetSnapHeights, type ContextSheetSnap } from './contextSheetModel';
import { isWorktreeChannelNotAllowedError } from './newSessionWorktree';
import { cloudParent, readCloudPage, type CloudBrowserPage, type CloudProject, type CloudReader } from './openmoCloudWorkspace';

interface Props extends Omit<CloudReader, 'current'> {
  selected?: CloudProject | null;
  disabled: boolean;
  onChoose(project: CloudProject): void;
}

export function OpenMoCloudWorkspace({ deviceId, openLink, invoke, selected, disabled, onChoose }: Props) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const heights = useMemo(() => computeContextSheetSnapHeights({
    screenHeight: height, safeAreaTopInset: insets.top,
  }), [height, insets.top]);
  const [visible, setVisible] = useState(false);
  const [snap, setSnap] = useState<ContextSheetSnap>('half');
  const [page, setPage] = useState<CloudBrowserPage | null>(null);
  const [host, setHost] = useState<CloudWorkspaceHost>();
  const [path, setPath] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const generation = useRef(0);
  useEffect(() => () => { generation.current++; }, [deviceId]);
  const close = () => {
    generation.current++;
    setVisible(false);
    setLoading(false);
  };
  const browse = async (target?: CloudWorkspaceHost, directory?: string) => {
    const sequence = ++generation.current;
    const current = () => sequence === generation.current;
    Keyboard.dismiss();
    setPage(null);
    setHost(target);
    setPath(directory ?? '');
    setLoading(true);
    setError('');
    setSnap(target ? 'full' : 'half');
    try {
      const result = await readCloudPage({ deviceId, invoke, openLink, current }, target, directory);
      if (!current()) return;
      setPage(result);
      if (result.kind === 'directory') setPath(result.path);
    } catch (reason) {
      if (current()) setError(t(isWorktreeChannelNotAllowedError(reason)
        ? 'session.new.cloudUnsupported' : 'session.new.cloudUnavailable'));
    } finally {
      if (current()) setLoading(false);
    }
  };
  const folder = page?.kind === 'directory' ? page : null;
  const parent = folder && cloudParent(folder.path);
  const canOpen = !loading && (path === '~' || isCloudDirectory(path));
  const canChoose = !!folder && folder.path === path && !disabled && !loading;
  const title = t('session.new.cloudTitle');
  return (
    <>
      <NewSessionSelector
        testID="newSession.cloudSelector" accessibilityRole="button" accessibilityLabel={title}
        label={selected ? title + ' · ' + selected.name : title}
        icon={<Cloud size={iconSize.lg} color={colors.textTertiary} />}
        disabled={disabled}
        onPress={() => { setVisible(true); void browse(); }}
      />
      {visible ? (
        <SheetModal visible onRequestClose={host ? () => void browse() : close} onBackdropPress={close}>
          <SheetSurface
            testID="newSession.cloudSheet" title={host?.name ?? title}
            onClose={close} onBack={host ? () => void browse() : undefined}
            heights={heights} snap={snap} onSnapChange={setSnap} bottomInset={insets.bottom}
            footer={folder ? (
              <NewTaskSelectionRow
                title={t('session.new.useCurrentRemoteDir')} subtitle={folder.path}
                testID="newSession.cloudChoose" disabled={!canChoose}
                onPress={() => {
                  if (!canChoose) return;
                  onChoose({ deviceId, hostId: folder.host.id, name: folder.host.name, path: folder.path });
                  close();
                }}
              />
            ) : undefined}
          >
            {!host ? <Text style={[styles.hint, { color: colors.textSecondary }]}>{t('session.new.cloudHelp')}</Text> : (
              <View style={[styles.pathRow, { backgroundColor: colors.surfaceChip }]}>
                <TextInput
                  testID="newSession.cloudPath" value={path} onChangeText={setPath} editable={!loading}
                  accessibilityLabel={t('session.new.enterProjectPath')} autoCorrect={false} autoCapitalize="none"
                  placeholder={host.kind === 'codespaces' ? '/workspaces' : '~'} placeholderTextColor={colors.textTertiary}
                  returnKeyType="go" style={[styles.input, { color: colors.textPrimary }]}
                  onSubmitEditing={() => { if (canOpen) void browse(host, path); }}
                />
                <Pressable disabled={!canOpen} accessibilityRole="button"
                  accessibilityLabel={t('session.new.enterDir', { name: path })}
                  onPress={() => void browse(host, path)} style={styles.open}>
                  <ArrowRight color={canOpen ? colors.textPrimary : colors.textTertiary} size={iconSize.lg} />
                </Pressable>
              </View>
            )}
            {loading ? <ActivityIndicator color={colors.textSecondary} /> : null}
            {error || (page?.kind === 'hosts' && !page.hosts.length) ? (
              <NewTaskSelectionRow title={error || t('session.new.cloudEmpty')}
                trailing={<RefreshCw size={iconSize.lg} color={colors.textSecondary} />}
                onPress={() => void browse(host, path || undefined)} />
            ) : null}
            {page?.kind === 'hosts' ? page.hosts.map(item => (
              <NewTaskSelectionRow key={item.id} title={item.name} testID="newSession.cloudHost"
                leading={<Server color={colors.textSecondary} size={iconSize.lg} />}
                subtitle={(item.kind === 'codespaces' ? 'GitHub Codespaces' : 'SSH') + ' · ' + item.id}
                selected={selected?.hostId === item.id}
                onPress={() => void browse(item, selected?.hostId === item.id ? selected.path : undefined)} />
            )) : null}
            {parent && host ? (
              <NewTaskSelectionRow title={t('session.new.parentDir')} subtitle={parent}
                leading={<ArrowUp size={iconSize.lg} color={colors.textSecondary} />}
                onPress={() => void browse(host, parent)} />
            ) : null}
            {folder?.truncated ? <Text style={[styles.hint, { color: colors.textSecondary }]}>{t('session.new.cloudTruncated')}</Text> : null}
            {folder?.directories.map(name => (
              <NewTaskSelectionRow key={name} title={name} testID="newSession.cloudFolder"
                leading={<Folder size={iconSize.lg} color={colors.textSecondary} />}
                onPress={() => void browse(folder.host, (folder.path === '/' ? '' : folder.path) + '/' + name)} />
            ))}
          </SheetSurface>
        </SheetModal>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  hint: { padding: spacing.md, fontSize: typeScale.bodySmall, lineHeight: lineHeight.body },
  pathRow: { flexDirection: 'row', alignItems: 'center', borderRadius: radius.control, margin: spacing.sm },
  input: { flex: 1, minWidth: 0, paddingHorizontal: spacing.md, fontSize: typeScale.body, minHeight: 44 },
  open: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});
