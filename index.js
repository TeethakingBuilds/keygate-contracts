import { TESTNET_PASSPHRASE, IRIS_SANDBOX, parseAmount, formatUnits, validateEvmAddress, decodeSolanaAddress, circleState, transactionHash, referenceList, parseIrisFeeQuote, destinationChain, encodeReceiveMessage, encodeUsdcBalanceOf, decodeUsdcBalance, cctpMessageParties, cctpMessageHeader } from './web-core.js';

const $ = (id) => document.getElementById(id);
const menuToggle = document.querySelector('.menu-toggle');
const navLinks = $('nav-links');
const navConnect = $('nav-connect');
const consoleConnect = $('console-connect');
const amountInput = $('transfer-amount');
const recipientInput = $('recipient-address');
const transferAction = $('transfer-action');
const dialog = $('review-dialog');
const reviewSign = $('review-sign');
let transferMode = 'direct';
let destination = { name: 'Ethereum', domain: '0', addressLabel: 'Ethereum address' };
let wallet = null;
let sdkPromise;
let prepared = null;
let signing = false;
let connecting = false;
let preparing = false;
let currentProof = null;
let currentClaim = null;
let claimVersion = 0;
let connectionVersion = 0;
let references = [];
let intentVersion = 0;
let proofVersion = 0;
const ACCESS_FLAG = 'keygate:wallet:granted';
try { references = referenceList(JSON.parse(localStorage.getItem('keygate:testnet:references') ?? '[]')); } catch { references = []; }

function hasGrantedAccess() {
  try { return sessionStorage.getItem(ACCESS_FLAG) === 'true'; } catch { return false; }
}
function rememberAccess(granted) {
  try {
    if (granted) sessionStorage.setItem(ACCESS_FLAG, 'true');
    else sessionStorage.removeItem(ACCESS_FLAG);
  } catch { /* Storage restrictions must not manufacture a connection. */ }
}
function setText(id, text) { const element = $(id); if (element) element.textContent = text; }
function setDisabled(id, disabled) { const element = $(id); if (element) element.disabled = disabled; }
function setHidden(id, hidden) { const element = $(id); if (element) element.hidden = hidden; }
function setProgress(step, confirmed = false) {
  const steps = ['connect', 'prepare', 'review', 'confirm'];
  const current = steps.indexOf(step);
  document.querySelectorAll('#send-progress [data-step]').forEach((item) => {
    const index = steps.indexOf(item.dataset.step);
    item.classList.toggle('active', index === current && !confirmed);
    item.classList.toggle('complete', index < current || (confirmed && index === current));
    if (index === current && !confirmed) item.setAttribute('aria-current', 'step');
    else item.removeAttribute('aria-current');
  });
}
function invalidateIntent() {
  intentVersion++;
  prepared = null;
  if (!signing) setProgress(wallet && isTestnet() ? 'prepare' : 'connect');
}
amountInput?.addEventListener('input', invalidateIntent);
recipientInput?.addEventListener('input', invalidateIntent);
$('bridge-hash')?.addEventListener('input', () => {
  proofVersion++;
  currentProof = null;
  currentClaim = null;
  claimVersion++;
  setDisabled('download-attestation', true);
  setDisabled('claim-destination', true);
  setHidden('attestation-details', true);
  setHidden('claim-explorer', true);
  setText('attestation-status', 'Hash changed. Query Circle again; no status is assumed.');
  setText('claim-status', 'No attested message selected. Query Circle first.');
  setText('claim-balance', '');
});

menuToggle?.addEventListener('click', () => {
  if (navLinks) menuToggle.setAttribute('aria-expanded', String(navLinks.classList.toggle('open')));
});
navLinks?.querySelectorAll('a, button').forEach((control) => control.addEventListener('click', closeMenu));
function closeMenu() {
  navLinks?.classList.remove('open');
  menuToggle?.setAttribute('aria-expanded', 'false');
}

function selectFlow(tab) {
  document.querySelectorAll('.flow-tab').forEach((candidate) => candidate.setAttribute('aria-selected', String(candidate === tab)));
  document.querySelectorAll('.flow-view').forEach((view) => {
    view.hidden = view.id !== tab.dataset.flow;
    view.classList.toggle('active', !view.hidden);
  });
}
document.querySelectorAll('.flow-tab').forEach((tab) => tab.addEventListener('click', () => selectFlow(tab)));
document.querySelectorAll('.route-button').forEach((button) => button.addEventListener('click', () => {
  document.querySelectorAll('.route-button').forEach((candidate) => candidate.classList.toggle('active', candidate === button));
  document.querySelectorAll('[data-route-domain]').forEach((domain) => { domain.textContent = button.dataset.domain; });
  document.querySelectorAll('[data-route-name]').forEach((name) => { name.textContent = button.dataset.name; });
}));

document.querySelectorAll('.transfer-tab').forEach((tab) => tab.addEventListener('click', () => {
  if (!recipientInput) return;
  transferMode = tab.dataset.transferMode;
  document.querySelectorAll('.transfer-tab').forEach((candidate) => candidate.setAttribute('aria-selected', String(candidate === tab)));
  recipientInput.value = '';
  invalidateIntent();
  updateTransferCopy();
}));
document.querySelectorAll('.destination-button').forEach((button) => button.addEventListener('click', () => {
  if (!recipientInput) return;
  document.querySelectorAll('.destination-button').forEach((candidate) => {
    candidate.classList.toggle('active', candidate === button);
    candidate.setAttribute('aria-checked', String(candidate === button));
  });
  destination = { name: button.dataset.destination, domain: button.dataset.domain, addressLabel: button.dataset.addressLabel };
  recipientInput.value = '';
  invalidateIntent();
  updateTransferCopy();
}));
document.querySelectorAll('.amount-preset').forEach((button) => button.addEventListener('click', () => {
  if (!amountInput) return;
  amountInput.value = button.dataset.amount;
  invalidateIntent();
  amountInput.focus();
}));
$('payment-execution')?.addEventListener('change', updateTransferCopy);
$('transfer-form')?.addEventListener('submit', (event) => { event.preventDefault(); void handleTransferAction(); });
navConnect?.addEventListener('click', () => { void connectWallet(); });
consoleConnect?.addEventListener('click', () => { void connectWallet(); });
transferAction?.addEventListener('click', handleTransferAction);
$('disconnect-wallet')?.addEventListener('click', disconnectWallet);
$('copy-address')?.addEventListener('click', async () => {
  if (!wallet || !isTestnet()) return;
  try {
    await navigator.clipboard.writeText(wallet.address);
    setText('receive-status', 'Testnet public address copied. Confirm the official USDC asset and trustline before receiving.');
  } catch { setText('receive-status', 'Clipboard unavailable. Select and copy the displayed public address.'); }
});
$('destination-connect')?.addEventListener('click', connectDestination);
$('refresh-quote')?.addEventListener('click', loadCircleQuote);
$('lookup-transaction')?.addEventListener('click', async () => {
  if ($('lookup-transaction').disabled || !$('history-hash') || !$('history-list')) return;
  $('lookup-transaction').disabled = true;
  try {
    const hash = transactionHash($('history-hash').value.trim());
    setText('history-status', `Querying ${hash}…`);
    await displayTransaction(hash);
    setText('history-status', `Ledger lookup returned for ${hash}. This does not identify the transaction as a Keygate payment.`);
  } catch (error) { setText('history-status', `${describe(error)} Outcome unknown; saved references are unchanged. Query the ledger before retrying.`); }
  finally { $('lookup-transaction').disabled = false; }
});
$('check-attestation')?.addEventListener('click', loadAttestation);
$('download-attestation')?.addEventListener('click', () => {
  if (!currentProof) return;
  const blob = new Blob([JSON.stringify(currentProof, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `circle-testnet-${currentProof.sourceTransaction}.json`;
  link.click();
  URL.revokeObjectURL(url);
});
$('claim-destination')?.addEventListener('click', () => { void claimDestination(); });
$('setup-policy')?.addEventListener('click', () => { void handleSetupAction('policy'); });
$('setup-route')?.addEventListener('click', () => { void handleSetupAction('route'); });
$('setup-approve')?.addEventListener('click', () => { void handleSetupAction('approve'); });
for (const id of ['setup-daily-limit', 'setup-monthly-limit', 'setup-approval-above', 'setup-domain', 'setup-route-enabled', 'setup-approve-amount']) {
  $(id)?.addEventListener('input', invalidateIntent);
  $(id)?.addEventListener('change', invalidateIntent);
}
$('review-accept')?.addEventListener('change', () => { setDisabled('review-sign', !$('review-accept').checked || signing); });
$('review-cancel')?.addEventListener('click', () => { if (!signing) dialog?.close(); });
dialog?.addEventListener('cancel', (event) => { if (signing) event.preventDefault(); });
dialog?.addEventListener('close', () => { invalidateIntent(); });
reviewSign?.addEventListener('click', signPayment);

function sdk() { sdkPromise ??= import('./wallet.bundle.js'); return sdkPromise; }
function isTestnet() { return wallet?.passphrase === TESTNET_PASSPHRASE; }
function setMessage(message, tone = '') {
  const element = $('app-message') ?? $('page-message');
  if (!element) return;
  element.textContent = message;
  element.classList.add('app-message');
  element.classList.toggle('error', tone === 'error');
  element.classList.toggle('success', tone === 'success');
}
function shorten(address) { return `${address.slice(0, 6)}…${address.slice(-6)}`; }
function describe(error) { return error instanceof Error ? error.message : 'Request failed.'; }
function setConnectBusy(busy) {
  connecting = busy;
  setDisabled('nav-connect', busy || signing);
  setDisabled('console-connect', busy || signing);
  setDisabled('transfer-action', busy || signing || preparing);
  setDisabled('disconnect-wallet', busy || signing || wallet === null);
  if (busy) { setText('nav-connect', 'Connecting…'); setText('console-connect', 'Connecting…'); }
  else {
    setText('nav-connect', wallet ? shorten(wallet.address) : 'Connect wallet');
    setText('console-connect', wallet ? 'Refresh' : 'Connect wallet');
  }
}

async function connectWallet({ restore = false } = {}) {
  if (connecting || signing || (restore && !hasGrantedAccess())) return;
  const version = ++connectionVersion;
  invalidateIntent();
  setMessage(restore ? 'Checking the previously connected wallet…' : 'Choose a wallet to connect…');
  setConnectBusy(true);
  try {
    const api = await sdk();
    if (version !== connectionVersion) return;
    const connection = await (restore ? api.restore() : api.connect());
    if (version !== connectionVersion) return;
    wallet = connection;
    if (!restore) rememberAccess(true);
    prepared = null;
    renderWallet();
    if (!isTestnet()) {
      setMessage('Mainnet signing is disabled. Switch your wallet to Stellar Testnet and reconnect.', 'error');
      return;
    }
    setProgress('prepare');
    if ($('wallet-balance')) {
      setMessage('Connected to Testnet. Reading native USDC from the official asset contract…');
      await refreshBalance(version);
    }
    if (version === connectionVersion) setMessage(restore ? 'Wallet access restored on Testnet. No transaction has been signed or submitted.' : transferAction ? 'Wallet connected. Choose a route and review before signing. CCTP burns are ready once the route is enabled and the messenger approved — see the bridge setup panel.' : 'Wallet connected to Stellar Testnet. No transaction has been signed or submitted.', 'success');
  } catch (error) {
    if (version !== connectionVersion) return;
    wallet = null;
    rememberAccess(false);
    renderWallet();
    setMessage(restore ? `Wallet access could not be restored: ${describe(error)} Disconnected; use Connect wallet to try again.` : describe(error), 'error');
  } finally { if (version === connectionVersion) setConnectBusy(false); }
}

async function disconnectWallet() {
  if (signing) return;
  connectionVersion++;
  wallet = null;
  invalidateIntent();
  rememberAccess(false);
  setConnectBusy(false);
  renderWallet();
  try {
    const api = await sdk();
    await api.disconnect();
  } catch {
    // Local state is already cleared; the kit session clears on the next connect.
  }
  setMessage('Disconnected for this browser session. Revoke site access in your wallet if desired.');
}
function renderWallet() {
  $('wallet-dot')?.classList.toggle('live', wallet !== null && isTestnet());
  navConnect?.classList.toggle('connected', wallet !== null);
  setText('wallet-address', wallet ? shorten(wallet.address) : 'No wallet connected');
  setText('wallet-detail', wallet ? `${wallet.walletName ?? 'Wallet'} · ${wallet.network}` : 'Wallet · Testnet required');
  setText('wallet-balance', wallet ? (isTestnet() ? 'Reading SAC…' : 'Testnet only') : 'Connect wallet');
  setText('console-network', wallet ? wallet.network.toLowerCase() : 'testnet');
  setText('nav-connect', wallet ? shorten(wallet.address) : 'Connect wallet');
  setText('console-connect', wallet ? 'Refresh' : 'Connect wallet');
  setText('receive-address', wallet && isTestnet() ? wallet.address : 'Connect a Testnet wallet to display your address.');
  setDisabled('copy-address', !isTestnet());
  setDisabled('disconnect-wallet', connecting || signing || wallet === null);
  updateTransferCopy();
}
async function refreshBalance(version = connectionVersion) {
  const address = wallet?.address;
  if (!$('wallet-balance') || !address || !isTestnet()) return;
  try {
    const balance = await (await sdk()).usdcBalance(address);
    if (version === connectionVersion && wallet?.address === address) setText('wallet-balance', formatUnits(balance));
  } catch {
    if (version === connectionVersion && wallet?.address === address) setText('wallet-balance', 'Unavailable');
  }
}
function updateTransferCopy() {
  if (!recipientInput || !transferAction || !$('payment-execution')) return;
  const bridge = transferMode === 'bridge';
  const directSac = !bridge && $('payment-execution').value === 'sac';
  setHidden('destination-field', !bridge);
  setHidden('execution-field', bridge);
  setHidden('destination-connect', !bridge);
  setHidden('refresh-quote', !bridge);
  setText('transfer-title', bridge ? `Stellar → ${destination.name}` : 'Stellar USDC payment');
  setText('amount-hint', bridge ? 'CCTP accepts 6 non-zero decimal places' : 'Up to 7 decimals for Stellar payments');
  setText('recipient-label', bridge ? destination.addressLabel : 'Stellar recipient');
  recipientInput.placeholder = bridge ? (destination.name === 'Solana' ? 'Base58 address' : '0x…') : 'G…';
  setText('destination-connect', `Connect ${destination.name === 'Solana' ? 'Phantom' : 'EVM wallet'} to fill recipient`);
  setText('quote-route', bridge ? `Stellar → ${destination.name} · domain ${destination.domain}` : 'Stellar → Stellar');
  setText('execution-readout', directSac ? 'Direct SAC · no policy guards' : 'Keygate policy · enforced on-chain');
  setText('execution-note', directSac ? 'Direct SAC · Testnet only' : 'Policy enforced · Testnet v0.1.0');
  setText('fee-label', bridge ? 'Circle Standard fee' : 'Network fee (XLM)');
  setText('fee-value', bridge ? 'Refresh live Circle quote' : 'Available after simulation');
  transferAction.textContent = !wallet ? 'Connect wallet to continue' : !isTestnet() ? 'Switch to Testnet' : bridge ? 'Simulate & review CCTP burn' : directSac ? 'Simulate & review Testnet payment' : 'Simulate & review policy-routed payment';
  invalidateIntent();
}

async function handleTransferAction() {
  if (!amountInput || !recipientInput || !transferAction || !dialog || !$('payment-execution') || !$('review-details') || !$('review-accept') || !reviewSign || !$('review-cancel') || !$('review-status')) return;
  if (connecting || signing || preparing || dialog.open) return;
  if (!wallet) { await connectWallet(); return; }
  if (!isTestnet()) { setMessage('Switch your wallet to Testnet and refresh the connection.', 'error'); return; }
  preparing = true;
  const version = intentVersion;
  try {
    parseAmount(amountInput.value, transferMode === 'bridge' ? 6 : 7);
    if (transferMode === 'bridge') {
      if (destination.name === 'Solana') decodeSolanaAddress(recipientInput.value.trim());
      else validateEvmAddress(recipientInput.value.trim());
      const api = await sdk();
      const current = await api.restore();
      if (version !== intentVersion) { setMessage('Transfer inputs changed. Prepare the current transfer again.'); return; }
      if (current.address !== wallet.address || current.passphrase !== TESTNET_PASSPHRASE) throw new Error('Wallet or network changed. Reconnect and prepare again.');
      transferAction.disabled = true;
      setMessage('Fetching the live Circle fee quote, then simulating the exact guarded burn. No transaction has been signed or submitted.');
      const quote = await fetchCircleQuote(Number(destination.domain));
      if (version !== intentVersion) { setMessage('Transfer inputs changed. The old quote was discarded; prepare again.'); return; }
      const input = { address: wallet.address, destinationDomain: Number(destination.domain), mintRecipient: recipientInput.value.trim(), destinationCaller: recipientInput.value.trim(), amount: amountInput.value, maxFee: quote.maxFee, minFinalityThreshold: 2000 };
      const result = await api.prepareBridge(input);
      if (version !== intentVersion) { setMessage('Transfer inputs changed. The old simulation was discarded; prepare again.'); return; }
      if (!wallet || wallet.address !== input.address || !isTestnet()) throw new Error('Wallet changed during preparation.');
      prepared = result;
      setText('fee-value', `Max fee ${quote.maxFee} USDC · min ${quote.minimumFee} USDC`);
      showReview(result, quote);
      setMessage('Simulation accepted. Review the destination, amount, and maximum fee before signing in your wallet.');
      return;
    }
    const api = await sdk();
    api.validStellarAddress(recipientInput.value.trim());
    const policyRouted = $('payment-execution').value === 'policy';
    transferAction.disabled = true;
    setMessage(policyRouted ? 'Simulating the exact policy-routed payment call. No transaction has been signed or submitted.' : 'Simulating the exact native USDC SAC call. No transaction has been signed or submitted.');
    const input = { address: wallet.address, recipient: recipientInput.value.trim(), amount: amountInput.value };
    const current = await api.restore();
    if (version !== intentVersion) { setMessage('Payment inputs changed. Prepare the current payment again.'); return; }
    if (current.address !== input.address || current.passphrase !== TESTNET_PASSPHRASE) throw new Error('Wallet or network changed. Reconnect and prepare again.');
    const result = policyRouted ? await api.preparePolicy(input) : await api.prepareDirect(input);
    if (version !== intentVersion) { setMessage('Payment inputs changed. The old simulation was discarded; prepare again.'); return; }
    if (!wallet || wallet.address !== input.address || !isTestnet()) throw new Error('Wallet changed during preparation.');
    prepared = result;
    setText('fee-value', `${formatUnits(result.fee)} XLM max`);
    showReview(result);
    setMessage('Simulation accepted. Review the asset, recipient, amount and maximum fee before signing in your wallet.');
  } catch (error) {
    setMessage(version === intentVersion ? describe(error) : 'Payment inputs changed. Prepare the current payment again.', 'error');
  } finally { preparing = false; transferAction.disabled = connecting || signing; }
}

function reviewCopy(result) {
  const expires = new Date(result.expiresAt * 1000).toISOString();
  switch (result.route) {
    case 'bridge':
      return {
        rows: [
          ['Network', 'Stellar Testnet'], ['Path', 'Guarded CCTP burn · enforced on-chain'], ['From', result.address],
          ['Destination', `${result.destinationDomain === 0 ? 'Ethereum' : result.destinationDomain === 5 ? 'Solana' : 'Base'} · domain ${result.destinationDomain}`],
          ['Mint recipient', result.mintRecipient], ['Destination caller', result.destinationCaller],
          ['Amount', `${result.amount} native USDC`], ['Maximum Circle fee', `${result.maxFee} USDC`],
          ['Finality', `Standard · ${result.minFinalityThreshold}`], ['Payments contract', result.payments], ['CCTP messenger', result.messenger],
          ['Reference', result.reference], ['Deadline', new Date(result.deadline * 1000).toISOString()], ['Expires', expires],
        ],
        warning: 'CCTP burn: native USDC is burned on Stellar and minted on the destination by Circle. A ledger-confirmed burn cannot be reversed.',
        label: 'I checked the destination, amount, max fee, asset, and network fee.',
      };
    case 'set_policy':
      return {
        rows: [
          ['Network', 'Stellar Testnet'], ['Path', 'Set spending policy'], ['Account', result.address],
          ['Daily limit', `${result.dailyLimit} USDC`], ['Monthly limit', `${result.monthlyLimit} USDC`], ['Approval above', `${result.approvalAbove} USDC`],
          ['Approvers', result.approvers.length === 0 ? 'none' : result.approvers.join(', ')], ['Approval threshold', String(result.approvalThreshold)],
          ['Allowlist only', result.allowlistOnly ? 'Yes' : 'No'], ['Payments contract', result.payments], ['Expires', expires],
        ],
        warning: 'This replaces the account spending policy on the Keygate payments contract. Testnet only.',
        label: 'I checked the account, amounts, and contract being called.',
      };
    case 'set_bridge_route':
      return {
        rows: [
          ['Network', 'Stellar Testnet'], ['Path', 'Enable bridge route'], ['Account', result.address],
          ['Destination', `${result.destinationDomain === 0 ? 'Ethereum' : result.destinationDomain === 5 ? 'Solana' : 'Base'} · domain ${result.destinationDomain}`],
          ['Route enabled', result.enabled ? 'Yes' : 'No'], ['Payments contract', result.payments], ['Expires', expires],
        ],
        warning: 'This enables or disables one CCTP destination route for your account. Testnet only.',
        label: 'I checked the account, destination, and contract being called.',
      };
    case 'approve':
      return {
        rows: [
          ['Network', 'Stellar Testnet'], ['Path', 'Approve CCTP messenger'], ['Account', result.address],
          ['Amount', `${result.amount} native USDC`], ['Spender', result.spender], ['USDC SAC', result.token],
          ['Approval lasts', `~6 days · until ledger ${result.expirationLedger}`], ['Expires', expires],
        ],
        warning: 'This lets Circle’s messenger spend up to this amount of your USDC for burns. It moves no USDC by itself. Testnet only.',
        label: 'I checked the account, amount, spender, and contract being called.',
      };
    case 'policy':
      return {
        rows: [
          ['Network', 'Stellar Testnet'], ['Path', 'Keygate policy · enforced on-chain'], ['From', result.address], ['To', result.recipient],
          ['Amount', `${result.amount} native USDC`], ['Maximum network fee', `${formatUnits(result.fee)} XLM`], ['Payments contract', result.payments],
          ['Reference', result.reference], ['Deadline', new Date(result.deadline * 1000).toISOString()], ['Expires', expires],
        ],
        warning: 'Keygate policy payment: the contract enforces limits, allowlist, and approvals in the same call as the transfer. Testnet only.',
        label: 'I checked the recipient, amount, asset, network fee, and policy path.',
      };
    default:
      return {
        rows: [
          ['Network', 'Stellar Testnet'], ['Path', 'Official USDC SAC · NO Keygate policy'], ['From', result.address], ['To', result.recipient],
          ['Amount', `${result.amount} native USDC`], ['Maximum network fee', `${formatUnits(result.fee)} XLM`], ['USDC SAC', result.token],
          ['USDC issuer', result.issuer], ['Expires', expires],
        ],
        warning: 'Direct SAC transfer: Keygate policy limits, allowlists, and quorum are NOT enforced. Testnet only. Never send real funds during development.',
        label: 'I checked the recipient, amount, asset, network fee, and unguarded payment path.',
      };
  }
}

function showReview(result, quote) {
  if (!dialog || !reviewSign || !$('review-details') || !$('review-status') || !$('review-accept')) return;
  const copy = reviewCopy(result);
  if (quote && result.route === 'bridge') {
    const feeRow = copy.rows.find(([label]) => label === 'Maximum Circle fee');
    if (feeRow) feeRow[1] = `${quote.maxFee} USDC · min ${quote.minimumFee} USDC · forward high ${quote.forwardFeeHigh} USDC`;
  }
  $('review-details').replaceChildren();
  for (const [label, value] of copy.rows) {
    const term = document.createElement('dt'); term.textContent = label;
    const definition = document.createElement('dd'); definition.textContent = value;
    $('review-details').append(term, definition);
  }
  setText('review-warning', copy.warning);
  setText('review-accept-text', copy.label);
  $('review-status').textContent = 'Nothing has been submitted.';
  $('review-accept').checked = false;
  reviewSign.disabled = true;
  setProgress('review');
  dialog.showModal();
}
async function signPayment() {
  if (!dialog || !reviewSign || !$('review-accept') || !$('review-cancel') || !$('review-status')) return;
  if (!prepared || !$('review-accept').checked || signing) return;
  const snapshot = prepared;
  let submissionAttempted = false;
  signing = true;
  reviewSign.disabled = true;
  $('review-cancel').disabled = true;
  setConnectBusy(false);
  try {
    $('review-status').textContent = 'Approve only this reviewed Testnet transaction in your wallet.';
    const api = await sdk();
    const signed = await api.signPrepared(snapshot);
    setProgress('confirm');
    saveReference(snapshot.address, snapshot.hash);
    $('review-status').textContent = `Submitting ${snapshot.hash}. Do not resend if the response is delayed.`;
    let submission;
    submissionAttempted = true;
    try { submission = await api.submitSigned(signed); }
    catch (error) {
      $('review-status').textContent = `${describe(error)} Outcome unknown: ${snapshot.hash}. Query the ledger before retrying.`;
      setMessage(`Submission not confirmed: ${snapshot.hash}. Query the ledger before any retry.`, 'error');
      await displayTransaction(snapshot.hash);
      return;
    }
    const accepted = submission.status !== 'TRY_AGAIN_LATER';
    $('review-status').textContent = accepted ? `RPC reports ${submission.status}: ${snapshot.hash}. Waiting for ledger confirmation.` : `RPC deferred submission: ${snapshot.hash}. Acceptance is not confirmed; query the ledger before retrying. Checking without resending.`;
    setMessage(accepted ? 'RPC reports pending or duplicate, not settlement. Polling Stellar Testnet RPC.' : `RPC deferred submission: ${snapshot.hash}. Outcome unknown; query the ledger before retrying. Checking the saved hash without resending.`);
    let outcome;
    for (let attempt = 0; attempt < 20; attempt++) {
      outcome = await api.getTransaction(snapshot.hash);
      updateHistoryStatus(snapshot.hash, outcome);
      if (outcome.status !== 'NOT_FOUND') break;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    if (outcome.status === 'SUCCESS') {
      setProgress('confirm', true);
      $('review-status').textContent = `Ledger ${outcome.ledger} confirmed the transaction.`;
      setMessage(`Testnet transaction confirmed in ledger ${outcome.ledger}.`, 'success');
      if (snapshot.route === 'bridge') {
        try { localStorage.setItem('keygate:testnet:last-burn', snapshot.hash); } catch { setMessage('Browser storage unavailable. Copy the burn hash before leaving.'); }
        $('review-status').textContent = `Ledger ${outcome.ledger} confirmed the burn (${snapshot.hash}). Circle attestation usually takes 5+ minutes — open Recovery with this hash to claim once attested.`;
        setMessage(`Burn confirmed in ledger ${outcome.ledger}. Attestation pending — check Recovery in a few minutes.`, 'success');
      }
      await refreshBalance();
    } else if (outcome.status === 'FAILED') {
      $('review-status').textContent = 'Ledger reports FAILED. Network fees may still have been charged.';
      setMessage('The ledger reports transaction failure.', 'error');
    } else {
      $('review-status').textContent = `Confirmation unknown: ${snapshot.hash}. Query the ledger before retrying; do not resend blindly.`;
      setMessage(`Confirmation timeout is unknown, not failure: ${snapshot.hash}. Query the ledger before retrying.`);
    }
  } catch (error) {
    const message = submissionAttempted ? `${describe(error)} Outcome unknown: ${snapshot.hash}. Query the ledger before retrying; the transaction may still settle.` : describe(error);
    $('review-status').textContent = message;
    setMessage(message, 'error');
  } finally {
    signing = false;
    prepared = null;
    $('review-cancel').disabled = false;
    setConnectBusy(false);
  }
}

function saveReference(account, hash) {
  references = [{ account, hash }, ...references.filter((entry) => entry.hash !== hash)].slice(0, 30);
  try { localStorage.setItem('keygate:testnet:references', JSON.stringify(references)); } catch { setMessage('Browser storage unavailable. Copy the transaction hash before leaving.'); }
  renderReferences();
}
function renderReferences() {
  const list = $('history-list');
  if (!list) return;
  list.replaceChildren();
  if (references.length === 0) { list.textContent = 'No tracked transactions in this browser.'; return; }
  for (const entry of references) {
    const row = document.createElement('div'); row.className = 'history-item'; row.dataset.hash = entry.hash;
    const text = document.createElement('div');
    const code = document.createElement('code'); code.textContent = entry.hash;
    const status = document.createElement('small'); status.textContent = 'Saved reference — status not checked'; status.dataset.status = '';
    const button = document.createElement('button'); button.className = 'button'; button.textContent = 'Refresh';
    button.addEventListener('click', async () => {
      button.disabled = true;
      try { updateHistoryStatus(entry.hash, await (await sdk()).getTransaction(entry.hash)); }
      catch { status.textContent = 'RPC unavailable — outcome unknown. Query the ledger before retrying.'; }
      finally { button.disabled = false; }
    });
    text.append(code, status); row.append(text, button); list.append(row);
  }
}
function updateHistoryStatus(hash, result) {
  const list = $('history-list');
  if (!list) return;
  const row = [...list.children].find((entry) => entry.dataset.hash === hash);
  const status = row?.querySelector('[data-status]');
  if (!status) return;
  status.textContent = result.status === 'SUCCESS' ? `Ledger-confirmed SUCCESS · ledger ${result.ledger}` : result.status === 'FAILED' ? `Ledger-confirmed FAILED · ledger ${result.ledger}` : 'Not found in RPC retention — outcome unknown, not failed. Query the ledger before retrying.';
}
async function displayTransaction(hash) {
  const list = $('history-list');
  if (!list) return;
  const api = await sdk();
  const outcome = await api.getTransaction(hash);
  if (![...list.children].some((entry) => entry.dataset.hash === hash)) {
    if (!list.querySelector('.history-item')) list.replaceChildren();
    const row = document.createElement('div'); row.className = 'history-item'; row.dataset.hash = hash;
    const text = document.createElement('div'); const code = document.createElement('code'); code.textContent = hash;
    const status = document.createElement('small'); status.dataset.status = ''; text.append(code, status); row.append(text); list.append(row);
  }
  updateHistoryStatus(hash, outcome);
}

async function connectDestination() {
  if (!$('destination-connect') || !recipientInput) return;
  $('destination-connect').disabled = true;
  const selected = { ...destination };
  try {
    let address;
    if (selected.name === 'Solana') {
      const provider = window.phantom?.solana;
      if (!provider?.isPhantom) throw new Error('Phantom Solana wallet not detected. Paste your recipient address instead.');
      const result = await provider.connect();
      address = result.publicKey.toString();
      decodeSolanaAddress(address);
    } else {
      const provider = window.ethereum;
      if (!provider?.request) throw new Error('No injected EVM wallet detected. Paste a recipient address instead.');
      const chain = await provider.request({ method: 'eth_chainId' });
      const required = selected.name === 'Base' ? '0x14a34' : '0xaa36a7';
      if (chain?.toLowerCase() !== required) throw new Error(`Select ${selected.name === 'Base' ? 'Base Sepolia' : 'Ethereum Sepolia'} in your EVM wallet first.`);
      const accounts = await provider.request({ method: 'eth_requestAccounts' });
      address = accounts[0];
      validateEvmAddress(address);
    }
    if (destination.name !== selected.name || transferMode !== 'bridge') return;
    recipientInput.value = address;
    invalidateIntent();
    setMessage(`${selected.name} recipient filled from wallet access. This does not authorize any burn or mint.`, 'success');
  } catch (error) { setMessage(describe(error), 'error'); }
  finally { $('destination-connect').disabled = false; }
}

async function fetchJson(url) {
  const response = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`Provider returned ${response.status}. No fee or status is assumed.`);
  return response.json();
}
async function handleSetupAction(kind) {
  if (connecting || signing || preparing || dialog?.open) return;
  if (!wallet) { await connectWallet(); return; }
  if (!isTestnet()) { setMessage('Switch your wallet to Testnet and refresh the connection.', 'error'); return; }
  preparing = true;
  const version = intentVersion;
  try {
    const api = await sdk();
    const current = await api.restore();
    if (version !== intentVersion) { setMessage('Setup inputs changed. Prepare the current setup again.'); return; }
    if (current.address !== wallet.address || current.passphrase !== TESTNET_PASSPHRASE) throw new Error('Wallet or network changed. Reconnect and prepare again.');
    setMessage('Simulating the exact setup call. No transaction has been signed or submitted.');
    let result;
    if (kind === 'policy') {
      result = await api.prepareSetPolicy({ address: wallet.address, dailyLimit: $('setup-daily-limit').value, monthlyLimit: $('setup-monthly-limit').value, approvalAbove: $('setup-approval-above').value, approvers: [], approvalThreshold: 0, allowlistOnly: false });
    } else if (kind === 'route') {
      result = await api.prepareSetBridgeRoute({ address: wallet.address, destinationDomain: Number($('setup-domain').value), enabled: $('setup-route-enabled').checked });
    } else {
      result = await api.prepareApprove({ address: wallet.address, amount: $('setup-approve-amount').value });
    }
    if (version !== intentVersion) { setMessage('Setup inputs changed. The old simulation was discarded; prepare again.'); return; }
    if (!wallet || wallet.address !== result.address || !isTestnet()) throw new Error('Wallet changed during preparation.');
    prepared = result;
    showReview(result);
    setText('setup-status', 'Simulation accepted. Review the exact transaction in the dialog before signing in your wallet.');
    setMessage('Simulation accepted. Review the exact transaction before signing in your wallet.');
  } catch (error) {
    setText('setup-status', version === intentVersion ? describe(error) : 'Setup inputs changed. Prepare the current setup again.');
    setMessage(version === intentVersion ? describe(error) : 'Setup inputs changed. Prepare the current setup again.', 'error');
  } finally { preparing = false; }
}

async function fetchCircleQuote(destinationDomain) {
  const rows = await fetchJson(`${IRIS_SANDBOX}/v2/burn/USDC/fees/27/${destinationDomain}?forward=true`);
  return parseIrisFeeQuote(rows, destinationDomain);
}

async function loadCircleQuote() {
  if (!$('refresh-quote')) return;
  const domain = destination.domain;
  $('refresh-quote').disabled = true;
  setText('fee-value', 'Querying Circle…');
  try {
    const quote = await fetchCircleQuote(Number(domain));
    if (destination.domain !== domain || transferMode !== 'bridge') return;
    setText('fee-value', `Min ${quote.minimumFee} USDC · forward high ${quote.forwardFeeHigh} USDC · max fee ${quote.maxFee} USDC · quoted ${new Date().toLocaleTimeString()}`);
    setMessage('Live Circle Standard fee received. The burn signs the forward high as its max fee cap; the minimum fee is the route charge. This is not a signed commitment.');
  } catch (error) {
    if (destination.domain === domain && transferMode === 'bridge') { setText('fee-value', 'Quote unavailable'); setMessage(describe(error), 'error'); }
  } finally { $('refresh-quote').disabled = false; }
}
async function loadAttestation() {
  if (!$('check-attestation') || !$('bridge-hash') || !$('download-attestation') || !$('attestation-details') || !$('attestation-status')) return;
  if ($('check-attestation').disabled) return;
  const version = ++proofVersion;
  let hash;
  currentProof = null;
  $('download-attestation').disabled = true;
  $('attestation-details').hidden = true;
  $('check-attestation').disabled = true;
  try {
    hash = transactionHash($('bridge-hash').value.trim());
    $('attestation-status').textContent = `Querying Circle Iris Sandbox for ${hash} — no state assumed.`;
    const response = await fetchJson(`${IRIS_SANDBOX}/v2/messages/27?transactionHash=${hash}`);
    if (version !== proofVersion || $('bridge-hash').value.trim().toLowerCase() !== hash) return;
    if (!Array.isArray(response.messages) || response.messages.some((message) => !message || typeof message !== 'object')) throw new Error('Unexpected Circle response. Settlement remains unknown.');
    if (response.messages.length === 0) { $('attestation-status').textContent = `Circle has no message for Testnet source ${hash} yet.`; return; }
    const states = response.messages.map(circleState);
    $('attestation-status').textContent = `Source ${hash} · ${states.map((state, index) => `Message ${index + 1}: ${state.label}`).join(' | ')}`;
    $('attestation-details').hidden = false;
    $('attestation-details').textContent = `Source transaction: ${hash}\n${response.messages.map((message, index) => `Message ${index + 1} · Circle status: ${message.status ?? 'unknown'} · forward: ${message.forwardState ?? 'not reported'} · destination tx: ${message.forwardTxHash ?? 'not reported'}`).join('\n')}`;
    if (states.some((state) => state.attested)) {
      currentProof = { provider: IRIS_SANDBOX, sourceDomain: 27, sourceTransaction: hash, messages: response.messages };
      $('download-attestation').disabled = false;
      const attested = response.messages.find((message) => circleState(message).attested);
      let claimDomain = Number(attested?.destinationDomain);
      if (![0, 5, 6].includes(claimDomain) && typeof attested?.message === 'string') {
        // Iris v2 does not report destinationDomain on the message; it is
        // encoded in the CCTP message header (bytes 8-11).
        try { claimDomain = cctpMessageHeader(attested.message).destinationDomain; } catch { /* leave unusable; reported below */ }
      }
      if (attested && [0, 6].includes(claimDomain) && typeof attested.message === 'string' && typeof attested.attestation === 'string') {
        currentClaim = { destinationDomain: claimDomain, message: attested.message, attestation: attested.attestation };
        setDisabled('claim-destination', false);
        setText('claim-status', `Attestation ready for domain ${claimDomain}. The claim must come from the destination caller the burn named — check your EVM wallet account before submitting.`);
      } else if (attested && claimDomain === 5) {
        setText('claim-status', 'Attestation ready for Solana (domain 5). Solana claims are preview-only in this demo — submit through the Solana program.');
      } else {
        setText('claim-status', 'Attestation ready, but the destination domain was not reported. Query Circle again before claiming.');
      }
    }
  } catch (error) {
    if (version === proofVersion) $('attestation-status').textContent = `${hash ? `Source ${hash} · ` : ''}${describe(error)} Transfer status unknown. Query the source ledger before retrying any transfer.`;
  } finally { $('check-attestation').disabled = false; }
}

async function claimDestination() {
  const button = $('claim-destination');
  if (!button || !currentClaim || button.disabled) return;
  const version = ++claimVersion;
  button.disabled = true;
  setText('claim-status', 'Checking the destination wallet…');
  try {
    const chain = destinationChain(currentClaim.destinationDomain);
    const provider = window.ethereum;
    if (!provider?.request) throw new Error('No injected EVM wallet detected. Open this page in a browser with MetaMask to claim.');
    const chainId = await provider.request({ method: 'eth_chainId' });
    if (typeof chainId !== 'string' || chainId.toLowerCase() !== chain.chainIdHex) throw new Error(`Select ${chain.name} in your EVM wallet first.`);
    const accounts = await provider.request({ method: 'eth_requestAccounts' });
    const from = accounts?.[0];
    validateEvmAddress(from);
    const parties = cctpMessageParties(currentClaim.message);
    if (parties.destinationCaller !== '0x0000000000000000000000000000000000000000' && parties.destinationCaller.toLowerCase() !== from.toLowerCase()) {
      throw new Error(`This burn only allows ${parties.destinationCaller} to claim. Switch your EVM wallet to that account first — any other account reverts.`);
    }
    setText('claim-status', `Submitting the claim from ${from}. Approve only this transaction in your wallet.`);
    const data = encodeReceiveMessage(currentClaim.message, currentClaim.attestation);
    const txHash = await provider.request({ method: 'eth_sendTransaction', params: [{ from, to: chain.transmitter, data, value: '0x0' }] });
    if (typeof txHash !== 'string' || !/^0x[0-9a-f]{64}$/i.test(txHash)) throw new Error('The wallet returned an unexpected claim transaction hash.');
    setText('claim-status', `Claim submitted: ${txHash}. Waiting for destination confirmation — submitted is not settled.`);
    const explorer = $('claim-explorer');
    if (explorer) { explorer.href = `${chain.explorer}/tx/${txHash}`; explorer.hidden = false; explorer.textContent = `View claim on ${chain.explorerName}`; }
    let receipt = null;
    for (let attempt = 0; attempt < 30; attempt++) {
      if (version !== claimVersion) return;
      receipt = await provider.request({ method: 'eth_getTransactionReceipt', params: [txHash] });
      if (receipt) break;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    if (!receipt) { setText('claim-status', `Claim ${txHash} not confirmed yet. Verify on the explorer before retrying; do not resend blindly.`); return; }
    if (receipt.status !== '0x1') { setText('claim-status', `Destination reports the claim transaction failed (${txHash}). No USDC was minted by this attempt.`); return; }
    setText('claim-status', `Destination confirmed the claim (${txHash}). Checking the minted USDC balance…`);
    const balance = await provider.request({ method: 'eth_call', params: [{ from, to: chain.usdc, data: encodeUsdcBalanceOf(parties.mintRecipient) }, 'latest'] });
    setText('claim-balance', `${formatUnits(decodeUsdcBalance(balance), 6)} USDC on ${chain.name} for ${parties.mintRecipient}.`);
    setText('claim-status', `Claim confirmed on ${chain.name}. The balance above is the on-chain USDC balance for the mint recipient.`);
  } catch (error) {
    if (version === claimVersion) setText('claim-status', describe(error));
  } finally {
    if (version === claimVersion) button.disabled = !currentClaim;
  }
}

renderReferences();
renderWallet();
if ($('bridge-hash')) {
  try {
    const lastBurn = localStorage.getItem('keygate:testnet:last-burn');
    if (lastBurn && !$('bridge-hash').value) $('bridge-hash').value = lastBurn;
  } catch { /* Storage restrictions must not manufacture a burn hash. */ }
}
if (hasGrantedAccess()) void connectWallet({ restore: true });
