// Run by global setup, with DATA_DIR and ENCRYPTION_KEY pointing at the throwaway server's data:
// creates the test account and an API token for the extension, and prints the token.
const { createUser, createApiToken } = await import('../../server/src/auth/users.ts');
const [username, password] = process.argv.slice(2);
const user = await createUser(username!, password!);
process.stdout.write(createApiToken(user.id, 'regression suite'));
