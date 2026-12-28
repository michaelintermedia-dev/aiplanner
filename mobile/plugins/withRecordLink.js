// The widget's link after Android dropped the app from memory (bug fix, 2026-12-29): the window comes
// back with the intent that first opened it (the icon), and the widget's link arrives as a new intent
// before the app listens - it was lost and nothing recorded. Kept as the window's intent, so
// Linking.getInitialURL() (lib/recordLink.ts, catchMissedRecordLink) finds it. Widget links only.
const { withMainActivity } = require('expo/config-plugins')

const MARK = '// widget link (plugins/withRecordLink.js)'
const CODE = `
  ${MARK}
  override fun onNewIntent(intent: android.content.Intent) {
    if (intent.data?.host == "record") setIntent(intent)
    super.onNewIntent(intent)
  }
`

const addRecordLink = (source) => {
  if (source.includes(MARK)) return source
  const start = /class MainActivity : ReactActivity\(\) \{\r?\n/
  if (!start.test(source)) throw new Error('withRecordLink: MainActivity has changed')
  return source.replace(start, (line) => line + CODE.slice(1) + '\n')
}

module.exports = function withRecordLink(config) {
  return withMainActivity(config, (c) => {
    c.modResults.contents = addRecordLink(c.modResults.contents)
    return c
  })
}
module.exports.addRecordLink = addRecordLink
