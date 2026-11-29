const config = require('../../config');
const { runDoctor, formatDoctorReport } = require('../../lib/doctor');
const { formatSuccess, formatWarning, formatError, renderBox } = require('../../lib/smallcaps');

module.exports = {
  name: 'doctor',
  alias: ['diagnosa', 'kesehatan', 'health'],
  category: 'owner',
  description: 'Diagnostik kesehatan sistem (DB, disk, backup, panel, server)',
  cooldown: 10,
  groupOnly: false,
  adminOnly: false,
  ownerOnly: true,
  premiumOnly: false,

  async execute(ctx) {
    const report = runDoctor({ commandCount: ctx.commands?.size || 0 });
    const title = report.healthy ? 'ꜱɪꜱᴛᴇᴍ ꜱᴇʜᴀᴛ' : 'ᴘᴇʀʟᴜ ᴘᴇʀʜᴀᴛɪᴀɴ';
    const body = formatDoctorReport(report).split('\n');

    if (report.healthy) await ctx.reply(renderBox(title, body));
    else if (report.fail > 0) await ctx.reply(formatError(title, body));
    else await ctx.reply(formatWarning(title, body));
  },
};
