<?php
declare(strict_types=1);

const SILABS_DATA_DIR = __DIR__ . DIRECTORY_SEPARATOR . 'data';
const SILABS_ANALYTICS_FILE = SILABS_DATA_DIR . DIRECTORY_SEPARATOR . 'analytics.json';
const SILABS_ADMIN_FILE = SILABS_DATA_DIR . DIRECTORY_SEPARATOR . 'admin.json';
const SILABS_USERS_FILE = SILABS_DATA_DIR . DIRECTORY_SEPARATOR . 'users.json';
const SILABS_NOTICES_FILE = SILABS_DATA_DIR . DIRECTORY_SEPARATOR . 'notices.json';
const SILABS_UPLOADS_DIR = __DIR__ . DIRECTORY_SEPARATOR . 'uploads';
const SILABS_APKS_FILE = SILABS_DATA_DIR . DIRECTORY_SEPARATOR . 'apks.json';
const SILABS_MAX_APK_BYTES = 104857600; // 100 MB

const SILABS_ALLOWED_APPS = [
    'ovaai' => 'OvaAI',
    'minimids' => 'Minimids',
];

const SILABS_ALLOWED_EVENTS = [
    'page_view',
    'director_share',
    'enquiry_whatsapp',
    'enquiry_email',
    'product_click',
];
const SILABS_ALLOWED_ROLES = ['admin', 'editor', 'viewer'];

function silabs_send_security_headers(): void
{
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: strict-origin-when-cross-origin');
    header('Permissions-Policy: camera=(), microphone=(), geolocation=()');
    header('Cache-Control: no-store, no-cache, must-revalidate');
}

function silabs_ensure_data_dir(): void
{
    if (!is_dir(SILABS_DATA_DIR)) {
        mkdir(SILABS_DATA_DIR, 0750, true);
    }
}

function silabs_clean_text(string $value, int $maxLen = 120): string
{
    $clean = preg_replace('/[\x00-\x1F\x7F]+/u', ' ', $value);
    $clean = trim((string) $clean);
    if (function_exists('mb_substr')) {
        return mb_substr($clean, 0, $maxLen, 'UTF-8');
    }
    return substr($clean, 0, $maxLen);
}

function silabs_clean_multiline(string $value, int $maxLen = 600): string
{
    $clean = preg_replace('/[\x00-\x09\x0B\x0C\x0E-\x1F\x7F]+/u', ' ', $value);
    $clean = trim((string) $clean);
    if (function_exists('mb_substr')) {
        return mb_substr($clean, 0, $maxLen, 'UTF-8');
    }
    return substr($clean, 0, $maxLen);
}

function silabs_read_json(string $filePath, array $fallback): array
{
    if (!is_file($filePath)) {
        return $fallback;
    }
    $handle = fopen($filePath, 'rb');
    if ($handle === false) {
        return $fallback;
    }
    flock($handle, LOCK_SH);
    $contents = stream_get_contents($handle);
    flock($handle, LOCK_UN);
    fclose($handle);

    if (!is_string($contents) || $contents === '') {
        return $fallback;
    }
    $decoded = json_decode($contents, true);
    return is_array($decoded) ? $decoded : $fallback;
}

function silabs_write_json(string $filePath, array $data): bool
{
    silabs_ensure_data_dir();
    $encoded = json_encode($data, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES);
    if ($encoded === false) {
        return false;
    }
    $handle = fopen($filePath, 'c+b');
    if ($handle === false) {
        return false;
    }
    if (!flock($handle, LOCK_EX)) {
        fclose($handle);
        return false;
    }
    ftruncate($handle, 0);
    rewind($handle);
    $written = fwrite($handle, $encoded);
    fflush($handle);
    flock($handle, LOCK_UN);
    fclose($handle);
    return $written !== false;
}

function silabs_default_analytics(): array
{
    return [
        'totals' => [
            'page_view' => 0,
            'director_share' => 0,
            'enquiry_whatsapp' => 0,
            'enquiry_email' => 0,
            'product_click' => 0,
        ],
        'daily' => [],
        'directors' => [],
        'products' => [],
        'services' => [],
        'referrers' => [],
        'devices' => [],
        'paths' => [],
        'recent' => [],
        'updatedAt' => gmdate('c'),
    ];
}

function silabs_record_event(array $payload): void
{
    $type = isset($payload['type']) && is_string($payload['type']) ? $payload['type'] : '';
    if (!in_array($type, SILABS_ALLOWED_EVENTS, true)) {
        return;
    }

    $label = silabs_clean_text((string) ($payload['label'] ?? ''), 120);
    $path = silabs_clean_text((string) ($payload['path'] ?? '/'), 120);
    $referrer = silabs_clean_text((string) ($payload['referrer'] ?? 'Direct'), 120);
    $device = silabs_clean_text((string) ($payload['device'] ?? 'Desktop'), 24);
    if ($referrer === '') {
        $referrer = 'Direct';
    }
    if ($path === '') {
        $path = '/';
    }
    if (!in_array($device, ['Desktop', 'Mobile', 'Tablet'], true)) {
        $device = 'Desktop';
    }

    silabs_ensure_data_dir();
    $handle = fopen(SILABS_ANALYTICS_FILE, 'c+b');
    if ($handle === false) {
        return;
    }
    if (!flock($handle, LOCK_EX)) {
        fclose($handle);
        return;
    }

    $raw = stream_get_contents($handle);
    $data = is_string($raw) && $raw !== '' ? json_decode($raw, true) : null;
    if (!is_array($data)) {
        $data = silabs_default_analytics();
    }
    foreach (SILABS_ALLOWED_EVENTS as $evt) {
        if (!isset($data['totals'][$evt])) {
            $data['totals'][$evt] = 0;
        }
    }

    $today = gmdate('Y-m-d');
    if (!isset($data['daily'][$today]) || !is_array($data['daily'][$today])) {
        $data['daily'][$today] = [
            'page_view' => 0,
            'director_share' => 0,
            'enquiries' => 0,
            'product_click' => 0,
        ];
    }

    $data['totals'][$type] = (int) ($data['totals'][$type] ?? 0) + 1;

    if ($type === 'page_view') {
        $data['daily'][$today]['page_view']++;
        $data['paths'][$path] = (int) ($data['paths'][$path] ?? 0) + 1;
        $data['referrers'][$referrer] = (int) ($data['referrers'][$referrer] ?? 0) + 1;
        $data['devices'][$device] = (int) ($data['devices'][$device] ?? 0) + 1;
    } elseif ($type === 'director_share') {
        $data['daily'][$today]['director_share']++;
        if ($label !== '') {
            $data['directors'][$label] = (int) ($data['directors'][$label] ?? 0) + 1;
        }
    } elseif ($type === 'product_click') {
        $data['daily'][$today]['product_click']++;
        if ($label !== '') {
            $data['products'][$label] = (int) ($data['products'][$label] ?? 0) + 1;
        }
    } elseif ($type === 'enquiry_whatsapp' || $type === 'enquiry_email') {
        $data['daily'][$today]['enquiries']++;
        if ($label !== '') {
            $data['services'][$label] = (int) ($data['services'][$label] ?? 0) + 1;
        }
    }

    if (count($data['daily']) > 60) {
        ksort($data['daily']);
        $data['daily'] = array_slice($data['daily'], -60, null, true);
    }

    $recent = is_array($data['recent'] ?? null) ? $data['recent'] : [];
    array_unshift($recent, [
        'type' => $type,
        'label' => $label !== '' ? $label : $path,
        'device' => $device,
        'referrer' => $referrer,
        'timestamp' => gmdate('c'),
    ]);
    $data['recent'] = array_slice($recent, 0, 40);
    $data['updatedAt'] = gmdate('c');

    ftruncate($handle, 0);
    rewind($handle);
    fwrite($handle, (string) json_encode($data, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES));
    fflush($handle);
    flock($handle, LOCK_UN);
    fclose($handle);
}

function silabs_env_admin_password(): string
{
    $env = getenv('ANALYTICS_ADMIN_PASSWORD');
    return is_string($env) ? trim($env) : '';
}

function silabs_env_admin_user(): string
{
    $env = getenv('ANALYTICS_ADMIN_USER');
    $clean = is_string($env) ? silabs_clean_text($env, 60) : '';
    return $clean !== '' ? $clean : 'admin';
}

function silabs_read_users(): array
{
    $data = silabs_read_json(SILABS_USERS_FILE, []);
    $users = isset($data['users']) && is_array($data['users']) ? $data['users'] : [];

    if (empty($users) && is_file(SILABS_ADMIN_FILE)) {
        $legacy = silabs_read_json(SILABS_ADMIN_FILE, []);
        if (!empty($legacy['username']) && !empty($legacy['passwordHash'])) {
            $migrated = [
                'id' => 'usr_' . bin2hex(random_bytes(6)),
                'username' => silabs_clean_text((string) $legacy['username'], 40),
                'displayName' => silabs_clean_text((string) $legacy['username'], 80),
                'role' => 'admin',
                'active' => true,
                'passwordHash' => (string) $legacy['passwordHash'],
                'createdAt' => (string) ($legacy['createdAt'] ?? gmdate('c')),
            ];
            $users = [$migrated];
            silabs_write_json(SILABS_USERS_FILE, ['users' => $users]);
        }
    }

    return $users;
}

function silabs_save_users(array $users): bool
{
    return silabs_write_json(SILABS_USERS_FILE, ['users' => array_values($users)]);
}

function silabs_portal_is_configured(): bool
{
    return silabs_env_admin_password() !== '' || count(silabs_read_users()) > 0;
}

function silabs_authenticate_user(string $username, string $password): ?array
{
    $cleanUser = silabs_clean_text($username, 60);
    $envPass = silabs_env_admin_password();

    if ($envPass !== '') {
        $expectedUser = silabs_env_admin_user();
        if (
            hash_equals(strtolower($expectedUser), strtolower($cleanUser)) &&
            hash_equals(hash('sha256', $envPass), hash('sha256', $password))
        ) {
            return [
                'id' => 'env-admin',
                'username' => $expectedUser,
                'displayName' => 'Workspace Administrator',
                'role' => 'admin',
                'active' => true,
                'envManaged' => true,
            ];
        }
    }

    foreach (silabs_read_users() as $user) {
        if (empty($user['active'])) {
            continue;
        }
        $storedName = (string) ($user['username'] ?? '');
        $storedHash = (string) ($user['passwordHash'] ?? '');
        if ($storedName !== '' && hash_equals(strtolower($storedName), strtolower($cleanUser)) && password_verify($password, $storedHash)) {
            $role = in_array((string) ($user['role'] ?? ''), SILABS_ALLOWED_ROLES, true) ? (string) $user['role'] : 'viewer';
            return [
                'id' => (string) ($user['id'] ?? ''),
                'username' => $storedName,
                'displayName' => (string) ($user['displayName'] ?? $storedName),
                'role' => $role,
                'active' => true,
                'envManaged' => false,
            ];
        }
    }

    return null;
}

function silabs_resolve_session_user(string $uid): ?array
{
    if ($uid === '') {
        return null;
    }
    if ($uid === 'env-admin' && silabs_env_admin_password() !== '') {
        return [
            'id' => 'env-admin',
            'username' => silabs_env_admin_user(),
            'displayName' => 'Workspace Administrator',
            'role' => 'admin',
            'active' => true,
            'envManaged' => true,
        ];
    }
    foreach (silabs_read_users() as $user) {
        if ((string) ($user['id'] ?? '') === $uid && !empty($user['active'])) {
            $role = in_array((string) ($user['role'] ?? ''), SILABS_ALLOWED_ROLES, true) ? (string) $user['role'] : 'viewer';
            return [
                'id' => (string) $user['id'],
                'username' => (string) $user['username'],
                'displayName' => (string) ($user['displayName'] ?? $user['username']),
                'role' => $role,
                'active' => true,
                'envManaged' => false,
            ];
        }
    }
    return null;
}

function silabs_read_notices(): array
{
    $data = silabs_read_json(SILABS_NOTICES_FILE, []);
    if (isset($data['notices']) && is_array($data['notices'])) {
        return $data['notices'];
    }
    return [
        [
            'id' => 'ntc_welcome',
            'title' => 'Silabs Workspace & Board Portal Live',
            'body' => 'Shareable director cards point to https://silabs.com.ng/#director-* and first-party analytics record visits, shares, and enquiries automatically.',
            'category' => 'Governance',
            'author' => 'System',
            'createdAt' => gmdate('c'),
        ],
    ];
}

function silabs_save_notices(array $notices): bool
{
    return silabs_write_json(SILABS_NOTICES_FILE, ['notices' => array_slice(array_values($notices), 0, 50)]);
}

function silabs_board_directory(): array
{
    return [
        ['tier' => 'Tier 01', 'name' => 'Mr. Simeon Serverun', 'role' => 'Managing Director & Director of Technology and Innovation', 'slug' => 'director-simeon-serverun'],
        ['tier' => 'Tier 02', 'name' => 'Mr. Ishaq Muhammad Idris', 'role' => 'Director of Operations', 'slug' => 'director-ishaq-muhammad-idris'],
        ['tier' => 'Tier 03', 'name' => 'Miss. Simon Nancy Mshellia', 'role' => 'Director of Finance and Budgeting', 'slug' => 'director-simon-nancy-mshellia'],
        ['tier' => 'Tier 03', 'name' => 'Mr. Abubakar M. Sadiq', 'role' => 'Director of Media and Public Relations & Director of Information Security', 'slug' => 'director-abubakar-m-sadiq'],
        ['tier' => 'Tier 03', 'name' => 'Miss. Abel Priscilla', 'role' => 'Director of Project Management', 'slug' => 'director-abel-priscilla'],
        ['tier' => 'Tier 03', 'name' => 'Mr. Ahmad Abdullahi', 'role' => 'Director of Marketing and Sales', 'slug' => 'director-ahmad-abdullahi'],
        ['tier' => 'Tier 03', 'name' => 'Mr. Ishaya Hakuri', 'role' => 'Director of Human Resources', 'slug' => 'director-ishaya-hakuri'],
    ];
}

function silabs_ensure_uploads_dir(): void
{
    if (!is_dir(SILABS_UPLOADS_DIR)) {
        mkdir(SILABS_UPLOADS_DIR, 0750, true);
    }
}

function silabs_resolve_apk_path(string $appId): ?string
{
    if (!isset(SILABS_ALLOWED_APPS[$appId])) {
        return null;
    }
    return SILABS_UPLOADS_DIR . DIRECTORY_SEPARATOR . $appId . '.apk';
}

function silabs_valid_apk_file(string $filePath): bool
{
    if (!is_file($filePath)) {
        return false;
    }
    $size = filesize($filePath);
    if (!is_int($size) || $size < 4 || $size > SILABS_MAX_APK_BYTES) {
        return false;
    }
    $handle = fopen($filePath, 'rb');
    if ($handle === false) {
        return false;
    }
    $magic = fread($handle, 4);
    fclose($handle);
    return $magic === "PK\x03\x04";
}

function silabs_read_apks(): array
{
    $data = silabs_read_json(SILABS_APKS_FILE, []);
    $rawApps = isset($data['apps']) && is_array($data['apps']) ? $data['apps'] : [];
    $result = [];
    foreach (SILABS_ALLOWED_APPS as $appId => $appName) {
        $entry = $rawApps[$appId] ?? null;
        $apkPath = silabs_resolve_apk_path($appId);
        if (is_array($entry) && $apkPath !== null && silabs_valid_apk_file($apkPath)) {
            $result[$appId] = [
                'id' => $appId,
                'name' => $appName,
                'version' => silabs_clean_text((string) ($entry['version'] ?? '1.0.0'), 32),
                'notes' => silabs_clean_multiline((string) ($entry['notes'] ?? ''), 300),
                'sizeBytes' => (int) filesize($apkPath),
                'originalName' => silabs_clean_text((string) ($entry['originalName'] ?? ($appId . '.apk')), 100),
                'uploadedBy' => silabs_clean_text((string) ($entry['uploadedBy'] ?? 'Admin'), 80),
                'updatedAt' => (string) ($entry['updatedAt'] ?? gmdate('c')),
            ];
        } else {
            $result[$appId] = null;
        }
    }
    return $result;
}

function silabs_save_apks(array $apps): bool
{
    return silabs_write_json(SILABS_APKS_FILE, ['apps' => $apps]);
}

function silabs_public_apks_payload(): array
{
    $stored = silabs_read_apks();
    $publicApps = [];
    foreach (SILABS_ALLOWED_APPS as $appId => $appName) {
        $item = $stored[$appId] ?? null;
        if (is_array($item)) {
            $safeVer = preg_replace('/[^A-Za-z0-9._-]/', '', (string) $item['version']);
            $publicApps[$appId] = [
                'id' => $appId,
                'name' => $appName,
                'version' => $item['version'],
                'notes' => $item['notes'],
                'sizeBytes' => $item['sizeBytes'],
                'updatedAt' => $item['updatedAt'],
                'downloadUrl' => '/portal/download.php?app=' . $appId,
                'downloadFilename' => 'silabs-' . $appId . ($safeVer !== '' ? '-v' . $safeVer : '') . '.apk',
            ];
        } else {
            $publicApps[$appId] = null;
        }
    }
    return ['apps' => $publicApps];
}

