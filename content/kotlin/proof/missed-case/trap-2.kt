// Trap "open": any class may extend Shape, so the when expression demands else.
open class Shape
class Circle : Shape()
class Square : Shape()
class Triangle : Shape()

fun name(s: Shape): String = when (s) {
    is Circle -> "circle"
    is Square -> "square"
    is Triangle -> "triangle"
}

fun main() {
    println(name(Triangle()))
}
