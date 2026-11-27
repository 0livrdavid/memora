// Check BrowserWindow before touching webContents; Electron getters can throw after destroy.
function windowAlive(win){return Boolean(win&&!win.isDestroyed()&&win.webContents&&!win.webContents.isDestroyed());}
function windowSender(win,event){return windowAlive(win)&&event?.sender===win.webContents;}
module.exports={windowAlive,windowSender};
