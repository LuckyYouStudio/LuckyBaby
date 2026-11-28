// iOS 27 起，用新 SDK 打包的 App 必须采用 UIScene 生命周期，否则启动即被系统终止
// （崩溃点：UIApplicationEvaluateRuntimeIssueForNoSceneLifecycleAdoption）。
// Expo SDK 57 的模板还是老式 AppDelegate + window，这个插件在 prebuild 时补上：
//   1. Info.plist 加 UIApplicationSceneManifest（单窗口）
//   2. AppDelegate 只创建 RN 工厂，不再自己建 window
//   3. 追加 SceneDelegate：在场景连接时建 window 并启动 RN；深链接/通用链接转回 AppDelegate 原有处理
const { withInfoPlist, withAppDelegate } = require('@expo/config-plugins');

const START_BLOCK = `#if os(iOS) || os(tvOS)
    window = UIWindow(frame: UIScreen.main.bounds)
    factory.startReactNative(
      withModuleName: "main",
      in: window,
      launchOptions: launchOptions)
#endif
`;

const SCENE_DELEGATE = `
// MARK: - UIScene 生命周期（由 plugins/withSceneLifecycle.js 生成）
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
    guard let windowScene = scene as? UIWindowScene,
      let appDelegate = UIApplication.shared.delegate as? AppDelegate,
      let factory = appDelegate.reactNativeFactory else { return }

    // 冷启动时的深链接不再出现在 launchOptions 里，从场景参数补回去，Linking.getInitialURL 才拿得到
    var launchOptions = appDelegate.pendingLaunchOptions ?? [:]
    if let url = connectionOptions.urlContexts.first?.url {
      launchOptions[.url] = url
    } else if let activity = connectionOptions.userActivities.first(where: { $0.activityType == NSUserActivityTypeBrowsingWeb }),
      let url = activity.webpageURL {
      launchOptions[.url] = url
    }

    let window = UIWindow(windowScene: windowScene)
    self.window = window
    appDelegate.window = window
    factory.startReactNative(withModuleName: "main", in: window, launchOptions: launchOptions)
  }

  func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    guard let appDelegate = UIApplication.shared.delegate as? AppDelegate else { return }
    for context in URLContexts {
      _ = appDelegate.application(UIApplication.shared, open: context.url, options: [:])
    }
  }

  func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
    guard let appDelegate = UIApplication.shared.delegate as? AppDelegate else { return }
    _ = appDelegate.application(UIApplication.shared, continue: userActivity, restorationHandler: { _ in })
  }
}
`;

module.exports = function withSceneLifecycle(config) {
  config = withInfoPlist(config, (c) => {
    c.modResults.UIApplicationSceneManifest = {
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [
          { UISceneConfigurationName: 'Default Configuration', UISceneDelegateClassName: '$(PRODUCT_MODULE_NAME).SceneDelegate' },
        ],
      },
    };
    return c;
  });

  config = withAppDelegate(config, (c) => {
    let src = c.modResults.contents;
    if (src.includes('class SceneDelegate')) return c;
    if (!src.includes(START_BLOCK)) throw new Error('withSceneLifecycle: AppDelegate 模板变了，找不到创建 window 的代码块，请对照更新插件');
    src = src.replace(START_BLOCK, '    // window 由 SceneDelegate 在场景连接时创建\n    pendingLaunchOptions = launchOptions\n');
    src = src.replace('  var reactNativeFactory: RCTReactNativeFactory?\n', '  var reactNativeFactory: RCTReactNativeFactory?\n  var pendingLaunchOptions: [UIApplication.LaunchOptionsKey: Any]?\n');
    if (!src.includes('pendingLaunchOptions: [')) throw new Error('withSceneLifecycle: 没能在 AppDelegate 里加上 pendingLaunchOptions');
    c.modResults.contents = src + SCENE_DELEGATE;
    return c;
  });
  return config;
};
