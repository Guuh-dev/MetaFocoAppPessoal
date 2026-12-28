// Node 26 in the restricted Windows session reports ENOMEM from uv_os_get_passwd.
// embedded-postgres only reads uid to decide whether to run as root.
const os = require('node:os');
try {
  os.userInfo();
} catch (error) {
  if (error?.code !== 'ERR_SYSTEM_ERROR' || error?.info?.syscall !== 'uv_os_get_passwd') throw error;
  os.userInfo = () => ({ uid: -1 });
  require('node:module').syncBuiltinESMExports();
}
