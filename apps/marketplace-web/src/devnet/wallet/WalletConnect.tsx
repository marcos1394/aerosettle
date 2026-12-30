import { useEffect, useRef, useState } from 'react';
import { useCopy } from '../i18n.tsx';
import { informationalPreview } from './permissions.ts';
import { useWalletIdentity } from './WalletIdentity.tsx';

function short(address: string) { return `${address.slice(0, 5)}…${address.slice(-5)}`; }
const stateLabels = {
  DISCONNECTED: ['Disconnected', 'Desconectada'], DISCOVERING: ['Discovering', 'Buscando'],
  CONNECTING: ['Connecting', 'Conectando'], CONNECTED: ['Connected', 'Conectada'],
  UNSUPPORTED: ['Unsupported', 'No compatible'], WRONG_NETWORK: ['Wrong network', 'Red incompatible'],
  ACCOUNT_CHANGED: ['Select account again', 'Selecciona la cuenta de nuevo'],
  DISCONNECTING: ['Disconnecting', 'Desconectando'], ERROR: ['Connection error', 'Error de conexión'],
} as const;
export function WalletConnect() {
  const c = useCopy();
  const { session, snapshot } = useWalletIdentity();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
    if (!open && dialog.current?.open) dialog.current.close();
    return () => dialog.current?.close();
  }, [open]);
  const close = () => { setOpen(false); trigger.current?.focus(); };
  const preview = informationalPreview();
  return <div className="devnet-wallet-control">
    <button ref={trigger} type="button" className="devnet-wallet-trigger" aria-haspopup="dialog"
      onClick={() => setOpen(true)}>
      {snapshot.address ? short(snapshot.address) : c('Connect Wallet', 'Conectar wallet')}
    </button>
    <dialog ref={dialog} className="devnet-wallet-dialog" aria-label={c('Wallet', 'Wallet')}
      onCancel={(event) => { event.preventDefault(); close(); }}
      onClick={(event) => { if (event.target === dialog.current) close(); }}>
      <div className="devnet-wallet-panel">
        <div className="devnet-wallet-heading"><h2>{c('Wallet', 'Wallet')}</h2>
          <button type="button" onClick={close} aria-label={c('Close wallet dialog', 'Cerrar diálogo de wallet')}>×</button></div>
        <p>{c('Connecting shares a public account only. It never grants permission to move funds.',
          'Conectar comparte solo una cuenta pública. Nunca concede permiso para mover fondos.')}</p>
        <p className="devnet-wallet-state" role="status">{c('Status', 'Estado')}: {c(stateLabels[snapshot.status][0], stateLabels[snapshot.status][1])}</p>
        {snapshot.error && <p role="alert">{c('Wallet action did not complete safely. Check the wallet and network, then try again.',
          'La acción no se completó de forma segura. Revisa la wallet y la red antes de reintentar.')}</p>}
        {snapshot.address && <div className="devnet-wallet-address">
          <strong>{c('Public address', 'Dirección pública')}</strong><code>{snapshot.address}</code>
          <button type="button" onClick={async () => {
            try { await navigator.clipboard.writeText(snapshot.address!); setCopied(true); }
            catch { setCopied(false); }
          }}>{copied ? c('Copied', 'Copiada') : c('Copy address', 'Copiar dirección')}</button>
        </div>}
        {snapshot.accounts.length > 1 && !snapshot.address && <fieldset>
          <legend>{c('Select authorized account', 'Selecciona una cuenta autorizada')}</legend>
          {snapshot.accounts.map((account) => <button type="button" key={account.address}
            onClick={() => session.selectAccount(account.address)}>{account.label ?? short(account.address)}</button>)}
        </fieldset>}
        {!snapshot.address && <div className="devnet-wallet-options">
          <h3>{c('Available wallets', 'Wallets disponibles')}</h3>
          {snapshot.wallets.length === 0 && <p>{c('No compatible wallet announced itself in this browser. Install Phantom or Solflare, then reopen this panel.',
            'Ninguna wallet compatible se anunció en este navegador. Instala Phantom o Solflare y vuelve a abrir este panel.')}</p>}
          {snapshot.wallets.map((wallet) => <button type="button" key={wallet.id}
            disabled={!wallet.supported || snapshot.status === 'CONNECTING' || snapshot.status === 'DISCONNECTING'}
            onClick={() => void session.connect(wallet.id)}>
            <span>{wallet.name}</span><small>{wallet.supported ? c('Connect', 'Conectar') : wallet.reason}</small>
          </button>)}
        </div>}
        {snapshot.walletId && <button type="button" className="devnet-wallet-disconnect"
          disabled={snapshot.status === 'DISCONNECTING'} onClick={() => void session.disconnect()}>
          {c('Disconnect', 'Desconectar')}</button>}
        <div className="devnet-wallet-policy">
          {snapshot.address && <p>{c('Check the active network in your wallet before approving any action.',
            'Comprueba la red activa en tu wallet antes de aprobar una operación.')}</p>}
          <details><summary>{c('Connection details', 'Detalles de conexión')}</summary>
            <dl><dt>Solana</dt><dd>{preview.network}</dd>
              <dt>Wallet</dt><dd>{snapshot.networkStatus}</dd>
              <dt>Program ID</dt><dd>{preview.program_id}</dd>
              <dt>Mint SPL</dt><dd>{preview.token_mint}</dd></dl>
            <small>{c('Wallet Standard cannot verify the active network. Wallet names are provided by the extensions.',
              'Wallet Standard no verifica la red activa. Las extensiones proporcionan los nombres de las wallets.')}</small>
          </details>
        </div>
      </div>
    </dialog>
  </div>;
}
