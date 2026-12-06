import './privileges.ts'; // first: stop being root (see there)
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

// Usage: tsx src/cli.ts create-user [username]
//        tsx src/cli.ts set-password [username]

async function ask(question: string, hidden = false): Promise<string> {
  let muted = false;
  const output = new Writable({
    write(chunk, _enc, cb) {
      if (!muted) process.stdout.write(chunk);
      cb();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  const answer = rl.question(question);
  muted = hidden;
  const value = await answer;
  rl.close();
  if (hidden) process.stdout.write('\n');
  return value.trim();
}

async function newPassword(): Promise<string> {
  const pw = await ask('Password (10+ characters): ', true);
  const again = await ask('Repeat password: ', true);
  if (pw !== again) throw new Error('Passwords do not match');
  return pw;
}

const [command, nameArg] = process.argv.slice(2);
try {
  if (command === 'generate-key') {
    // Doesn't touch the database, so it works before ENCRYPTION_KEY is set.
    const { generateKey } = await import('./crypto.ts');
    console.log(`ENCRYPTION_KEY=${generateKey()}`);
  } else if (command === 'create-user') {
    const { createUser } = await import('./auth/users.ts');
    const username = nameArg ?? (await ask('Username: '));
    const user = await createUser(username, await newPassword());
    console.log(`Created ${user.role === 'admin' ? 'the admin account' : 'user'} "${user.username}". Sign in at the website.`);
  } else if (command === 'set-password') {
    const { getUserByName, setPassword } = await import('./auth/users.ts');
    const username = nameArg ?? (await ask('Username: '));
    const user = getUserByName(username);
    if (!user) throw new Error(`No user called "${username}"`);
    await setPassword(user.id, await newPassword());
    console.log(`Password changed for "${user.username}".`);
  } else {
    console.log('Commands: generate-key, create-user [username], set-password [username]');
    process.exitCode = 1;
  }
} catch (err) {
  console.error(`Error: ${(err as Error).message}`);
  process.exitCode = 1;
}
