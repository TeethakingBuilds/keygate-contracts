export const TESTNET_HORIZON = 'https://horizon-testnet.stellar.org';
export const TESTNET_RPC = 'https://soroban-testnet.stellar.org';
export const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';
export const TESTNET_USDC_ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
export const TESTNET_USDC_SAC = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
/** Circle's CCTP V2 TokenMessengerMinter on Stellar Testnet (domain 27). */
export const TESTNET_CCTP = 'CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP';
/** The verified v0.1.0 Keygate deployment on Stellar Testnet (see TESTNET.md). */
export const TESTNET_KEYGATE_CORE = 'CBZRZMZQASGW552RBNDG4YUEM7EHMWFSNOZTM3XYDF2DVFLC3IYJLXP5';
export const TESTNET_KEYGATE_POLICY = 'CDQ6LJRVWGGFJLBN4VYIWTT56W267O5C4RVIRIUWRRB6SD6HD2IOIHAH';
export const TESTNET_KEYGATE_BREAKER = 'CCTZ5EUWWROUQIYHVRHGQKU4SA5LTZZFDI46NWH3R7CRP6XGQJKULQYE';
export const TESTNET_KEYGATE_MULTISIG = 'CBH2X55EWCPXSALTSF54TKN2FPMDM46J7ITIHKYXME5GRXNVS6HYURXL';
export const TESTNET_KEYGATE_PAYMENTS = 'CDYM4UQCPM64PVXBK7AWQWZEQPTCK6VHHYZBHCS5ELRTVVNP23QBQDNG';
export const IRIS_SANDBOX = 'https://iris-api-sandbox.circle.com';
/** Circle's CCTP V2 MessageTransmitter on EVM testnets (domain 0 and 6 share it). */
export const MESSAGE_TRANSMITTER_V2 = '0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275';
/** Native testnet USDC on Ethereum Sepolia (domain 0). */
export const ETHEREUM_SEPOLIA_USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
/** Native testnet USDC on Base Sepolia (domain 6). */
export const BASE_SEPOLIA_USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';

/** EVM destination chains the demo can claim on: Ethereum Sepolia (0) and Base Sepolia (6). */
const DESTINATION_CHAINS = {
  0: { name: 'Ethereum Sepolia', chainId: 11155111, chainIdHex: '0xaa36a7', usdc: ETHEREUM_SEPOLIA_USDC, transmitter: MESSAGE_TRANSMITTER_V2, explorer: 'https://sepolia.etherscan.io', explorerName: 'Sepolia Etherscan' },
  6: { name: 'Base Sepolia', chainId: 84532, chainIdHex: '0x14a34', usdc: BASE_SEPOLIA_USDC, transmitter: MESSAGE_TRANSMITTER_V2, explorer: 'https://sepolia.basescan.org', explorerName: 'BaseScan' },
};

export function destinationChain(destinationDomain) {
  const chain = DESTINATION_CHAINS[destinationDomain];
  if (!chain) throw new Error('Destination claims in this demo are EVM only: Ethereum Sepolia (0) or Base Sepolia (6). A Solana claim needs the Solana program.');
  return chain;
}

/**
 * Picks the Standard-finality (2000) row from a Circle Iris fee quote and
 * returns the fees as 6-decimal USDC strings. `minimumFee` and `forwardFee`
 * are amounts in 6-decimal USDC units — not basis points — so the max fee
 * the burn signs is the forwardFee "high" amount, not a percentage.
 */
export function parseIrisFeeQuote(rows, destinationDomain) {
  if (!Array.isArray(rows)) throw new Error('Circle returned an unexpected fee quote.');
  const standard = rows.find((row) => row && row.finalityThreshold === 2000);
  if (!standard) throw new Error('Circle returned no Standard-finality (2000) fee quote.');
  const minimumFee = Number(standard.minimumFee);
  const forwardHigh = Number(standard.forwardFee?.high);
  if (!Number.isInteger(minimumFee) || minimumFee < 0 || !Number.isInteger(forwardHigh) || forwardHigh < 0) throw new Error('Circle returned no valid Standard-finality fee quote.');
  return { destinationDomain, minimumFee: formatUnits(BigInt(minimumFee), 6), forwardFeeHigh: formatUnits(BigInt(forwardHigh), 6), maxFee: formatUnits(BigInt(forwardHigh), 6) };
}

export function hexToBytes(value) {
  if (typeof value !== 'string' || !/^0x(?:[0-9a-f]{2})+$/i.test(value)) throw new Error('Expected 0x-prefixed hex bytes.');
  const bytes = new Uint8Array((value.length - 2) / 2);
  for (let index = 0; index < bytes.length; index++) bytes[index] = parseInt(value.slice(2 + index * 2, 4 + index * 2), 16);
  return bytes;
}

export function bytesToHex(bytes) {
  return `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

/** keccak256('receiveMessage(bytes,bytes)') first 4 bytes — verified against ethers v6. */
export const RECEIVE_MESSAGE_SELECTOR = '0x57ecfd28';

function uint256(value) {
  const bytes = new Uint8Array(32);
  let remaining = BigInt(value);
  for (let index = 31; index >= 0; index--) {
    bytes[index] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }
  if (remaining !== 0n) throw new Error('Value does not fit in 256 bits.');
  return bytes;
}

function abiEncodedBytes(value) {
  const bytes = hexToBytes(value);
  const padded = new Uint8Array(Math.ceil(bytes.length / 32) * 32);
  padded.set(bytes);
  return padded;
}

/** ABI calldata for MessageTransmitterV2.receiveMessage(message, attestation). */
export function encodeReceiveMessage(message, attestation) {
  const messageBytes = hexToBytes(message);
  const attestationBytes = hexToBytes(attestation);
  const messageOffset = 64;
  const attestationOffset = 64 + 32 + Math.ceil(messageBytes.length / 32) * 32;
  const parts = [
    hexToBytes(RECEIVE_MESSAGE_SELECTOR),
    uint256(BigInt(messageOffset)),
    uint256(BigInt(attestationOffset)),
    uint256(BigInt(messageBytes.length)),
    abiEncodedBytes(message),
    uint256(BigInt(attestationBytes.length)),
    abiEncodedBytes(attestation),
  ];
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const calldata = new Uint8Array(total);
  let at = 0;
  for (const part of parts) { calldata.set(part, at); at += part.length; }
  return bytesToHex(calldata);
}

/** ABI calldata for ERC-20 balanceOf(account). Selector 0x70a08231. */
export function encodeUsdcBalanceOf(address) {
  validateEvmAddress(address);
  return `0x70a08231${'0'.repeat(24)}${address.slice(2).toLowerCase()}`;
}

/** A 32-byte eth_call return value as a USDC minor-unit integer. */
export function decodeUsdcBalance(value) {
  if (typeof value !== 'string' || !/^0x[0-9a-f]{64}$/i.test(value)) throw new Error('Expected a 32-byte USDC balance response.');
  return BigInt(value);
}

/**
 * The parties that matter for a claim, read from a Circle CCTP V2 message
 * (Circle technical guide offsets): the outer destinationCaller at byte 108
 * — the only address allowed to call receiveMessage — and, inside the burn
 * body, the mintRecipient at byte 148 + 36 and the amount at byte 148 + 68.
 * A message is at least 376 bytes (148-byte header + 228-byte burn body).
 */
export function cctpMessageParties(message) {
  const bytes = hexToBytes(message);
  if (bytes.length < 376) throw new Error('CCTP message is shorter than the 376-byte V2 minimum.');
  const addressAt = (offset) => bytesToHex(bytes.slice(offset + 12, offset + 32));
  let amount = 0n;
  for (const byte of bytes.slice(216, 248)) amount = (amount << 8n) + BigInt(byte);
  return { destinationCaller: addressAt(108), mintRecipient: addressAt(184), amount };
}

/**
 * The CCTP V2 message header: version (bytes 0-3), source domain (4-7),
 * destination domain (8-11), all big-endian uint32. Iris v2 does not
 * report the destination domain on the message object, so the recovery
 * page reads it from here instead of trusting the API field.
 */
export function cctpMessageHeader(message) {
  const bytes = hexToBytes(message);
  if (bytes.length < 12) throw new Error('CCTP message is shorter than the 12-byte V2 header.');
  const u32 = (offset) => Number((BigInt(bytes[offset]) << 24n) | (BigInt(bytes[offset + 1]) << 16n) | (BigInt(bytes[offset + 2]) << 8n) | BigInt(bytes[offset + 3]));
  return { version: u32(0), sourceDomain: u32(4), destinationDomain: u32(8) };
}

export function parseAmount(value, decimals = 7) {
  if (typeof value !== 'string' || value.length > 48 || !new RegExp(`^(?:0|[1-9]\\d*)(?:\\.\\d{1,7})?$`).test(value)) {
    throw new Error('Enter a positive decimal USDC amount without commas or exponents.');
  }
  const [whole, fraction = ''] = value.split('.');
  if (fraction.length > decimals && /[1-9]/.test(fraction.slice(decimals))) {
    throw new Error(`This route accepts at most ${decimals} non-zero decimal places.`);
  }
  const units = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(fraction.slice(0, decimals).padEnd(decimals, '0'));
  if (units <= 0n || units > 2n ** 127n - 1n) throw new Error('Amount must be positive and within the contract i128 range.');
  return units;
}

export function formatUnits(value, decimals = 7) {
  const units = BigInt(value);
  const whole = units / 10n ** BigInt(decimals);
  const fraction = (units % 10n ** BigInt(decimals)).toString().padStart(decimals, '0').replace(/0+$/, '');
  return `${whole}${fraction ? `.${fraction}` : ''}`;
}

export function validateEvmAddress(value) {
  if (!/^0x[a-fA-F0-9]{40}$/.test(value) || /^0x0{40}$/i.test(value)) {
    throw new Error('Enter a non-zero 20-byte Ethereum/Base address beginning with 0x.');
  }
}

export function decodeSolanaAddress(value) {
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  if (typeof value !== 'string' || value.length < 32 || value.length > 44) throw new Error('Enter a 32-byte Solana base58 address.');
  let number = 0n;
  for (const char of value) {
    const digit = alphabet.indexOf(char);
    if (digit < 0) throw new Error('Solana address contains an invalid base58 character.');
    number = number * 58n + BigInt(digit);
  }
  const bytes = [];
  while (number > 0n) {
    bytes.unshift(Number(number & 255n));
    number >>= 8n;
  }
  for (let index = 0; value[index] === '1'; index++) bytes.unshift(0);
  if (bytes.length !== 32 || bytes.every((byte) => byte === 0)) throw new Error('Solana address must encode 32 non-zero bytes.');
  return new Uint8Array(bytes);
}

export function circleState(message) {
  if (!message || typeof message !== 'object') return { label: 'Not found', attested: false };
  const attested = message.status === 'complete' && /^0x(?:[0-9a-f]{2})+$/i.test(message.attestation ?? '') && /^0x(?:[0-9a-f]{2})+$/i.test(message.message ?? '');
  if (message.forwardState === 'FAILED') return { label: 'Forwarding failed — recovery required', attested };
  if (message.forwardState === 'COMPLETE') return { label: 'Circle reports forwarded — verify destination transaction', attested };
  if (attested) return { label: 'Attestation ready — destination settlement not verified', attested };
  return { label: 'Waiting for Circle attestation', attested: false };
}

export function transactionHash(value) {
  if (!/^[0-9a-f]{64}$/i.test(value)) throw new Error('Enter a 64-character Stellar transaction hash.');
  return value.toLowerCase();
}

export function referenceList(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((entry) => entry && typeof entry.account === 'string' && /^G[A-Z2-7]{55}$/.test(entry.account) && typeof entry.hash === 'string' && /^[0-9a-f]{64}$/i.test(entry.hash)).slice(0, 30).map(({ account, hash }) => ({ account, hash: hash.toLowerCase() }));
}
