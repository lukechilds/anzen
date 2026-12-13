import ExpoModulesCore
import UIKit

// The wallet's and the vault's icons, drawn from the same outlines the rest of the app uses
// (src/Home.tsx), on a 24 by 24 grid. Template images: the control that shows them colours them.
enum PlaceGlyph {
  static func image(_ name: String, size: CGFloat) -> UIImage {
    let path = name == "wallet" ? wallet() : shield()
    let renderer = UIGraphicsImageRenderer(size: CGSize(width: size, height: size))
    let image = renderer.image { context in
      context.cgContext.scaleBy(x: size / 24, y: size / 24)
      UIColor.black.setFill()
      path.fill()
    }
    return image.withRenderingMode(.alwaysTemplate)
  }

  private static func shield() -> UIBezierPath {
    let path = UIBezierPath()
    path.move(to: CGPoint(x: 12, y: 2.6))
    path.addLine(to: CGPoint(x: 4.6, y: 5.4))
    path.addLine(to: CGPoint(x: 4.6, y: 11.3))
    path.addCurve(to: CGPoint(x: 12, y: 21.2), controlPoint1: CGPoint(x: 4.6, y: 16), controlPoint2: CGPoint(x: 7.7, y: 19.7))
    path.addCurve(to: CGPoint(x: 19.4, y: 11.3), controlPoint1: CGPoint(x: 16.3, y: 19.7), controlPoint2: CGPoint(x: 19.4, y: 16))
    path.addLine(to: CGPoint(x: 19.4, y: 5.4))
    path.close()
    return path
  }

  private static func wallet() -> UIBezierPath {
    let path = UIBezierPath(), quarter = CGFloat.pi / 2
    // The body, with the flap's corner at the top right.
    path.move(to: CGPoint(x: 5.5, y: 4.5))
    path.addArc(withCenter: CGPoint(x: 5.5, y: 7.5), radius: 3, startAngle: -quarter, endAngle: .pi, clockwise: false)
    path.addLine(to: CGPoint(x: 2.5, y: 16.5))
    path.addArc(withCenter: CGPoint(x: 5.5, y: 16.5), radius: 3, startAngle: .pi, endAngle: quarter, clockwise: false)
    path.addLine(to: CGPoint(x: 18.5, y: 19.5))
    path.addArc(withCenter: CGPoint(x: 18.5, y: 16.5), radius: 3, startAngle: quarter, endAngle: 0, clockwise: false)
    path.addLine(to: CGPoint(x: 21.5, y: 10.5))
    path.addArc(withCenter: CGPoint(x: 18.5, y: 10.5), radius: 3, startAngle: 0, endAngle: -quarter, clockwise: false)
    path.addLine(to: CGPoint(x: 18, y: 7.5))
    path.addLine(to: CGPoint(x: 18, y: 7))
    path.addArc(withCenter: CGPoint(x: 15.5, y: 7), radius: 2.5, startAngle: 0, endAngle: -quarter, clockwise: false)
    path.close()
    // The clasp, and the slot under the flap, cut out of it.
    path.append(UIBezierPath(arcCenter: CGPoint(x: 16, y: 14), radius: 1.3, startAngle: 0, endAngle: .pi * 2, clockwise: true))
    let slot = UIBezierPath()
    slot.move(to: CGPoint(x: 5.5, y: 6.5))
    slot.addLine(to: CGPoint(x: 15.5, y: 6.5))
    slot.addArc(withCenter: CGPoint(x: 15.5, y: 7), radius: 0.5, startAngle: -quarter, endAngle: 0, clockwise: true)
    slot.addLine(to: CGPoint(x: 16, y: 7.5))
    slot.addLine(to: CGPoint(x: 5.5, y: 7.5))
    slot.addArc(withCenter: CGPoint(x: 5.5, y: 6.5), radius: 1, startAngle: quarter, endAngle: -quarter, clockwise: true)
    slot.close()
    path.append(slot)
    path.usesEvenOddFillRule = true
    return path
  }
}

// Where you are, and the way to the other place: the system's segmented control, the wallet on
// the left and the vault on the right. On recent iOS it is the system's own glass.
final class PlaceSwitchView: ExpoView {
  let onChange = EventDispatcher()
  private let control = UISegmentedControl()

  var place = "wallet" {
    didSet { control.selectedSegmentIndex = place == "vault" ? 1 : 0 }
  }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    for (index, name) in ["wallet", "vault"].enumerated() {
      let image = PlaceGlyph.image(name, size: 18)
      image.accessibilityLabel = name == "wallet" ? "Wallet" : "Vault"
      control.insertSegment(with: image, at: index, animated: false)
    }
    control.selectedSegmentIndex = 0
    control.overrideUserInterfaceStyle = .dark
    control.addTarget(self, action: #selector(changed), for: .valueChanged)
    addSubview(control)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    control.frame = bounds
  }

  @objc private func changed() {
    onChange(["place": control.selectedSegmentIndex == 1 ? "vault" : "wallet"])
  }
}

// A short note about what a place is, as the system's popover: it points at what opened it and a
// tap anywhere else puts it away.
final class PlaceNote: UIViewController, UIPopoverPresentationControllerDelegate {
  private let stack = UIStackView()

  init(icon: String, title: String, lines: [String]) {
    super.init(nibName: nil, bundle: nil)
    overrideUserInterfaceStyle = .dark
    let heading = UILabel()
    heading.text = title
    heading.font = .systemFont(ofSize: 15.5, weight: .semibold)
    heading.textColor = .white
    heading.accessibilityTraits = .header
    let glyph = UIImageView(image: PlaceGlyph.image(icon, size: 17))
    glyph.tintColor = .white
    glyph.setContentHuggingPriority(.required, for: .horizontal)
    let head = UIStackView(arrangedSubviews: [glyph, heading])
    head.spacing = 7
    head.alignment = .center
    stack.axis = .vertical
    stack.spacing = 4
    stack.addArrangedSubview(head)
    stack.setCustomSpacing(7, after: head)
    for (index, line) in lines.enumerated() {
      let label = UILabel()
      label.text = line
      label.numberOfLines = 0
      label.font = .systemFont(ofSize: 14.5)
      label.textColor = UIColor.white.withAlphaComponent(index == 0 ? 0.86 : 0.62)
      stack.addArrangedSubview(label)
    }
    modalPresentationStyle = .popover
  }

  required init?(coder: NSCoder) { fatalError("not used") }

  override func viewDidLoad() {
    super.viewDidLoad()
    stack.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(stack)
    let guide = view.safeAreaLayoutGuide
    NSLayoutConstraint.activate([
      stack.leadingAnchor.constraint(equalTo: guide.leadingAnchor, constant: 18), stack.trailingAnchor.constraint(equalTo: guide.trailingAnchor, constant: -18),
      stack.topAnchor.constraint(equalTo: guide.topAnchor, constant: 15), stack.bottomAnchor.constraint(equalTo: guide.bottomAnchor, constant: -16),
    ])
    let width: CGFloat = 300
    let height = stack.systemLayoutSizeFitting(CGSize(width: width - 36, height: 0), withHorizontalFittingPriority: .required, verticalFittingPriority: .fittingSizeLevel).height
    preferredContentSize = CGSize(width: width, height: height + 31)
  }

  // A phone would otherwise show a popover as a sheet.
  func adaptivePresentationStyle(for controller: UIPresentationController, traitCollection: UITraitCollection) -> UIModalPresentationStyle { .none }

  // Shown from the frame of what was tapped, in the window's coordinates.
  static func show(icon: String, title: String, lines: [String], from frame: CGRect) {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    guard let window = scenes.flatMap({ $0.windows }).first(where: { $0.isKeyWindow }), var top = window.rootViewController else { return }
    while let next = top.presentedViewController { top = next }
    if top is PlaceNote { return }
    let note = PlaceNote(icon: icon, title: title, lines: lines)
    if let popover = note.popoverPresentationController {
      popover.sourceView = window
      popover.sourceRect = frame
      popover.permittedArrowDirections = .up
      popover.delegate = note
    }
    top.present(note, animated: true)
  }
}

// A bar at the top or the bottom of a screen: buttons that stay put while the screen scrolls
// beneath them. On iOS 26 and later what passes under it is blurred by the system, as under the
// system's own bars: the bar tells the scrolling view beside it that it sits over that edge.
final class EdgeBarView: ExpoView {
  private var edge: UIInteraction?
  private weak var scrolling: UIScrollView?
  // Changed by the app when the screen under the bar is another one.
  var watch = "" { didSet { setNeedsLayout() } }
  // Which edge of the scrolling view the bar sits over: "top" or "bottom".
  var side = "top" { didSet { if side != oldValue { scrolling = nil; setNeedsLayout() } } }
  // Nothing is under the bar to blur: the system's effect is put away until there is.
  var off = false { didSet { applyOff() } }

  private func applyOff() {
    guard #available(iOS 26.0, *), let scrolling else { return }
    if side == "bottom" { scrolling.bottomEdgeEffect.isHidden = off } else { scrolling.topEdgeEffect.isHidden = off }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    attach()
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    // The scrolling view may be mounted just after the bar.
    DispatchQueue.main.async { [weak self] in self?.attach() }
  }

  private func attach() {
    guard #available(iOS 26.0, *), window != nil else { return }
    let found = nearestScrollView()
    if found === scrolling && found != nil && edge != nil { return }
    if found == nil && scrolling == nil && edge == nil { return }
    if let edge { removeInteraction(edge) }
    edge = nil
    scrolling = found
    guard let found else { return }
    // Soft: what scrolls under the bar blurs away gradually, with no line along the bar.
    let bottom = side == "bottom"
    if bottom { found.bottomEdgeEffect.style = .soft } else { found.topEdgeEffect.style = .soft }
    let interaction = UIScrollEdgeElementContainerInteraction()
    interaction.scrollView = found
    interaction.edge = bottom ? .bottom : .top
    addInteraction(interaction)
    edge = interaction
    applyOff()
  }

  // The scrolling view this bar floats over: the nearest one beside it or beside its parents.
  private func nearestScrollView() -> UIScrollView? {
    var from: UIView = self
    for _ in 0..<3 {
      guard let parent = from.superview else { return nil }
      for sibling in parent.subviews where sibling !== from {
        if let found = Self.scrollView(in: sibling) { return found }
      }
      from = parent
    }
    return nil
  }

  private static func scrollView(in view: UIView) -> UIScrollView? {
    if let found = view as? UIScrollView { return found }
    for child in view.subviews {
      if let found = scrollView(in: child) { return found }
    }
    return nil
  }

  // Only the buttons take touches: the rest of the bar lets them through to what is beneath.
  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    let hit = super.hitTest(point, with: event)
    return hit === self ? nil : hit
  }
}
