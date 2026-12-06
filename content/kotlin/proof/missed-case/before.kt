// Enemy "missed case": Triangle was added later and falls into else unnoticed.
interface Shape
class Circle : Shape
class Square : Shape
class Triangle : Shape

fun name(s: Shape): String = when (s) {
    is Circle -> "circle"
    is Square -> "square"
    else -> "unknown"
}

fun main() {
    println(name(Triangle()))
}
