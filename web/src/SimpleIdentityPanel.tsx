import { useTSafe } from "./i18n/LanguageContext";
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import SimpleCollapsibleSection from './SimpleCollapsibleSection';
import { UiButton, UiTextField } from './ui/DesignLayer';

export default function SimpleIdentityPanel({
  npub,
  nsec,
  title = 'Identity',
  onRestoreNsec,
  onLogin,
  restoreMessage,
  onDownloadBackup,
  onRestoreBackupFile,
  backupMessage,
  backupPassphraseRequired = false,
  onProtectLocalState,
  onDisableLocalStateProtection,
  localStateProtected = false,
  localStateMessage,
}: {
  npub: string;
  nsec?: string;
  title?: string;
  onRestoreNsec?: (nsec: string) => void;
  onLogin?: () => void;
  restoreMessage?: string | null;
  onDownloadBackup?: (passphrase?: string) => void | Promise<void>;
  onRestoreBackupFile?: (
    file: File,
    passphrase?: string,
  ) => void | Promise<void>;
  backupMessage?: string | null;
  backupPassphraseRequired?: boolean;
  onProtectLocalState?: (passphrase: string) => void | Promise<void>;
  onDisableLocalStateProtection?: (passphrase?: string) => void | Promise<void>;
  localStateProtected?: boolean;
  localStateMessage?: string | null;
}) {
  const t = useTSafe();
  const [copied, setCopied] = useState(false);
  const [qrSrc, setQrSrc] = useState<string | null>(null);
  const [qrExpanded, setQrExpanded] = useState(false);
  const [restoreNsec, setRestoreNsec] = useState('');
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [showPrivateKey, setShowPrivateKey] = useState(false);

  useEffect(() => {
    let cancelled = false;

    if (!npub) {
      setQrSrc(null);
      return;
    }

    void QRCode.toDataURL(npub, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 168,
      color: {
        dark: '#0b0c0c',
        light: '#ffffff',
      },
    })
      .then((value: string) => {
        if (!cancelled) {
          setQrSrc(value);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setQrSrc(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [npub]);

  useEffect(() => {
    if (!qrExpanded) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setQrExpanded(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [qrExpanded]);

  async function copyNpub() {
    try {
      await navigator.clipboard.writeText(npub);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      setCopied(false);
    }
  }

  const hasLocalSecret = Boolean(nsec && nsec.trim());

  if (!npub) {
    return null;
  }

  return (
    <SimpleCollapsibleSection title={title} hideToggle>
      <div className='simple-identity-grid'>
        <div className='simple-identity-qr-wrap'>
          {qrSrc ? (
            <UiButton
              icon='qr'
              iconOnly
              className='simple-identity-qr-button'
              onPress={() => setQrExpanded(true)}
              aria-label='Expand npub QR code'
            >
              <img
                className='simple-identity-qr'
                src={qrSrc}
                alt='QR code for npub'
              />
            </UiButton>
          ) : (
            <div
              className='simple-identity-qr simple-identity-qr-fallback'
              aria-hidden='true'
            />
          )}
        </div>
        <div className='simple-identity-fields'>
          <div className='simple-identity-field'>
            <div className='simple-identity-label'>{t("identityPublic")}</div>
            <code className='simple-identity-code'>{npub}</code>
            <UiButton
              icon={copied ? 'check' : 'copy'}
              className='simple-voter-secondary'
              onPress={copyNpub}
            >
              {copied ? t("actionCopied") : t("copyId")}
            </UiButton>
          </div>
          <div className='simple-identity-field'>
            <div className='simple-identity-label'>{t("guardianSecret")}</div>
            {hasLocalSecret ? (
              <div className='simple-identity-secret-row'>
                <code className='simple-identity-code'>
                  {showPrivateKey ? nsec : t("identityHidden")}
                </code>
                <UiButton
                  icon={showPrivateKey ? 'view' : 'key'}
                  className='simple-voter-secondary'
                  onPress={() => setShowPrivateKey((value) => !value)}
                >
                  {showPrivateKey ? t("conceal") : t("clickReveal")}
                </UiButton>
              </div>
            ) : (
              <p className='simple-voter-note'>{t("externalSigner")}</p>
            )}
          </div>
          {onRestoreNsec && hasLocalSecret ? (
            <div className='simple-identity-restore'>
              <div className='simple-identity-label'>{t("restoreKey")}</div>
              <div className='simple-voter-inline-field'>
                <UiTextField
                  inputClassName='simple-voter-input simple-voter-input-inline'
                  inputProps={{
                    value: restoreNsec,
                    onChange: (event) => setRestoreNsec(event.target.value),
                    onKeyDown: (event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        onRestoreNsec(restoreNsec);
                      }
                    },
                    placeholder: 'nsec1...',
                    spellCheck: false,
                    autoCapitalize: 'off',
                    autoCorrect: 'off',
                  }}
                />
                <UiButton
                  icon='upload'
                  className='simple-voter-secondary'
                  onPress={() => onRestoreNsec(restoreNsec)}
                  isDisabled={!restoreNsec.trim()}
                >
                  {t("restoreIdentity")}
                </UiButton>
              </div>
              {restoreMessage ? (
                <p className='simple-voter-note'>{restoreMessage}</p>
              ) : null}
            </div>
          ) : null}
          {onLogin ? (
            <div className='simple-identity-restore'>
              <div className='simple-identity-label'>{t("actionLogin")}</div>
              <UiButton
                icon='login'
                className='simple-voter-secondary'
                onPress={onLogin}
              >
                {t("actionLogin")}
              </UiButton>
            </div>
          ) : null}
          {onDownloadBackup || onRestoreBackupFile ? (
            <div className='simple-identity-restore'>
              <div className='simple-identity-label'>{t("backup")}</div>
              <UiTextField
                inputClassName='simple-voter-input'
                inputProps={{
                  value: backupPassphrase,
                  onChange: (event) => setBackupPassphrase(event.target.value),
                  placeholder: backupPassphraseRequired ? t("backupPassword") : t("optionalBackup"),
                  type: 'password',
                  spellCheck: false,
                  autoCapitalize: 'off',
                  autoCorrect: 'off',
                }}
              />
              <div className='simple-voter-inline-field'>
                {onDownloadBackup ? (
                  <UiButton
                    icon='download'
                    className='simple-voter-secondary'
                    onPress={() => void onDownloadBackup(backupPassphrase)}
                    isDisabled={backupPassphraseRequired && !backupPassphrase.trim()}
                  >
                    {backupPassphraseRequired ? t("fullBackup") : t("downloadBackup")}
                  </UiButton>
                ) : null}
                {onRestoreBackupFile ? (
                  <label className='simple-voter-secondary simple-voter-file-button'>
                    {t("fullRestore")}
                    <input
                      className='simple-voter-file-input'
                      type='file'
                      accept='application/json,.json'
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) {
                          void onRestoreBackupFile(file, backupPassphrase);
                        }
                        event.currentTarget.value = '';
                      }}
                    />
                  </label>
                ) : null}
              </div>
              {backupMessage ? (
                <p className='simple-voter-note'>{backupMessage}</p>
              ) : null}
            </div>
          ) : null}
          {onProtectLocalState || onDisableLocalStateProtection ? (
            <div className='simple-identity-restore'>
              <div className='simple-identity-label'>{t("localState")}</div>
              <UiTextField
                inputClassName='simple-voter-input'
                inputProps={{
                  value: backupPassphrase,
                  onChange: (event) => setBackupPassphrase(event.target.value),
                  placeholder: t("localPassword"),
                  type: 'password',
                  spellCheck: false,
                  autoCapitalize: 'off',
                  autoCorrect: 'off',
                }}
              />
              <div className='simple-voter-inline-field'>
                {onProtectLocalState ? (
                  <UiButton
                    icon='shield'
                    className='simple-voter-secondary'
                    onPress={() => void onProtectLocalState(backupPassphrase)}
                    isDisabled={!backupPassphrase.trim()}
                  >
                    {localStateProtected
                      ? t("updatePassword")
                      : t("protect")}
                  </UiButton>
                ) : null}
                {onDisableLocalStateProtection ? (
                  <UiButton
                    icon='delete'
                    className='simple-voter-secondary'
                    onPress={() =>
                      void onDisableLocalStateProtection(backupPassphrase)
                    }
                  >
                    {t("unprotect")}
                  </UiButton>
                ) : null}
              </div>
              {localStateMessage ? (
                <p className='simple-voter-note'>{localStateMessage}</p>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
      {qrExpanded && qrSrc ? (
        <div
          className='simple-identity-qr-overlay'
          role='dialog'
          aria-modal='true'
          aria-label='Expanded npub QR code'
          onClick={() => setQrExpanded(false)}
        >
          <UiButton
            icon='cancel'
            className='simple-identity-qr-overlay-close'
            onPress={() => setQrExpanded(false)}
            aria-label='Close QR preview'
          >
            {t("actionClose")}
          </UiButton>
          <div
            className='simple-identity-qr-overlay-card'
            onClick={(event) => event.stopPropagation()}
          >
            <img
              className='simple-identity-qr-overlay-image'
              src={qrSrc}
              alt='Expanded QR code for npub'
            />
          </div>
        </div>
      ) : null}
    </SimpleCollapsibleSection>
  );
}
