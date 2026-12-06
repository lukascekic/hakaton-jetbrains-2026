// Right chip "sealed": when has no else, so every subtype needs its own branch.
sealed interface Shape
class Circle : Shape
class Square : Shape
class Triangle : Shape

fun name(s: Shape): String = when (s) {
    is Circle -> "circle"
    is Square -> "square"
    is Triangle -> "triangle"
}

fun main() {
    println(name(Triangle()))
}
