import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers
let out=CommandLine.arguments[1]
func color(_ r:CGFloat,_ g:CGFloat,_ b:CGFloat,_ a:CGFloat=1)->CGColor {CGColor(red:r/255,green:g/255,blue:b/255,alpha:a)}
func quote(_ c:CGContext,_ dx:CGFloat){c.saveGState();c.translateBy(x:dx,y:0);c.beginPath();c.move(to:CGPoint(x:40,y:44));c.addLine(to:CGPoint(x:53,y:44));c.addLine(to:CGPoint(x:53,y:58));c.addQuadCurve(to:CGPoint(x:43,y:73),control:CGPoint(x:53,y:69));c.addLine(to:CGPoint(x:38,y:66));c.addQuadCurve(to:CGPoint(x:44,y:58),control:CGPoint(x:44,y:64));c.addLine(to:CGPoint(x:36,y:58));c.addLine(to:CGPoint(x:36,y:48));c.addQuadCurve(to:CGPoint(x:40,y:44),control:CGPoint(x:36,y:44));c.closePath();c.fillPath();c.restoreGState()}
func render(_ name:String,_ size:Int,_ tray:Bool=false,_ alpha:CGFloat=1){let cs=CGColorSpaceCreateDeviceRGB();let c=CGContext(data:nil,width:size,height:size,bitsPerComponent:8,bytesPerRow:size*4,space:cs,bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue)!;c.translateBy(x:0,y:CGFloat(size));c.scaleBy(x:CGFloat(size)/112,y:-CGFloat(size)/112);c.setAllowsAntialiasing(true);c.setShouldAntialias(true)
 if tray {c.translateBy(x:10,y:(112-29*92/44)/2);c.scaleBy(x:92/44,y:92/44);c.translateBy(x:-36,y:-44);c.setFillColor(color(0,0,0,alpha));quote(c,0);quote(c,27)}
 else {c.saveGState();c.addPath(CGPath(roundedRect:CGRect(x:2,y:2,width:108,height:108),cornerWidth:27,cornerHeight:27,transform:nil));c.clip();let g=CGGradient(colorsSpace:cs,colors:[color(40,73,81),color(32,58,77)] as CFArray,locations:[0,1])!;c.drawLinearGradient(g,start:CGPoint(x:2,y:2),end:CGPoint(x:110,y:110),options:[]);c.restoreGState();c.translateBy(x:-2,y:-2.5);c.setFillColor(color(233,250,244));quote(c,0);c.setFillColor(color(133,188,202));quote(c,27)}
 let image=c.makeImage()!;let dest=CGImageDestinationCreateWithURL(URL(fileURLWithPath:out+"/"+name) as CFURL,UTType.png.identifier as CFString,1,nil)!;CGImageDestinationAddImage(dest,image,nil);precondition(CGImageDestinationFinalize(dest))}
render("memora-icon.png",1024)
for (suffix,size) in [("",18),("@2x",36)]{render("memora-trayTemplate"+suffix+".png",size,true);render("memora-tray-dimTemplate"+suffix+".png",size,true,110/255)}
