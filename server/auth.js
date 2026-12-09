import { createHash, randomBytes, randomUUID, scrypt as deriveKey } from 'node:crypto';
import { promisify } from 'node:util';
import { listenService, RequestError, sameSecret } from './http.js';
import { openStorage } from './storage.js';

const scrypt = promisify(deriveKey);
export const sessionSeconds = 7 * 24 * 60 * 60;

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

function loginFields(input) {
  const email = String(input.email ?? '').trim().toLowerCase();
  const password = typeof input.password === 'string' ? input.password : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new RequestError('Введите корректную электронную почту.');
  }
  if (password.length < 8 || password.length > 128) {
    throw new RequestError('Введите пароль длиной от 8 до 128 символов.');
  }
  return { email, password };
}

function publicUser({ id, name, email, demo }) {
  return { id, name, email: demo ? null : email, demo };
}

export async function startAuth(settings) {
  const storage = await openStorage(settings, 'vitajournal_identity');
  try {
    const users = await storage.collection('users', { unique: ['email'] });
    const sessions = await storage.collection('sessions');
    const invalidLoginSalt = randomBytes(16).toString('hex');

    async function issueSession(user) {
      const token = randomBytes(32).toString('hex');
      await sessions.add({
        id: hashToken(token),
        userId: user.id,
        expiresAt: new Date(Date.now() + sessionSeconds * 1000).toISOString()
      });
      return { user: publicUser(user), token };
    }

    const server = await listenService('identity', settings, {
      async register(input) {
        const { email, password } = loginFields(input);
        const name = String(input.name ?? '').trim();
        if (name.length < 2 || name.length > 60) {
          throw new RequestError('Введите имя длиной от 2 до 60 символов.');
        }
        const salt = randomBytes(16).toString('hex');
        const passwordHash = (await scrypt(password, salt, 64)).toString('hex');
        const user = { id: randomUUID(), name, email, salt, passwordHash, demo: false };
        if (!await users.add(user)) throw new RequestError('Аккаунт с этой почтой уже существует.', 409);
        return issueSession(user);
      },
      async login(input) {
        const { email, password } = loginFields(input);
        const user = await users.one({ email });
        const candidate = (await scrypt(password, user?.salt ?? invalidLoginSalt, 64)).toString('hex');
        if (!user || user.demo || !sameSecret(candidate, user.passwordHash)) {
          throw new RequestError('Неверная почта или пароль.', 401);
        }
        return issueSession(user);
      },
      async demo() {
        const id = randomUUID();
        const user = { id, name: 'Алекс', email: `${id}@demo.invalid`, demo: true };
        await users.add(user);
        return issueSession(user);
      },
      async session({ token }) {
        if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return null;
        const id = hashToken(token);
        const session = await sessions.one({ id });
        if (!session) return null;
        if (Date.parse(session.expiresAt) <= Date.now()) {
          await sessions.remove({ id });
          return null;
        }
        const user = await users.one({ id: session.userId });
        return user ? publicUser(user) : null;
      },
      async logout({ token }) {
        if (typeof token === 'string' && /^[a-f0-9]{64}$/.test(token)) {
          await sessions.remove({ id: hashToken(token) });
        }
        return true;
      }
    });
    server.on('close', () => void storage.close());
    return server;
  } catch (error) {
    await storage.close();
    throw error;
  }
}
