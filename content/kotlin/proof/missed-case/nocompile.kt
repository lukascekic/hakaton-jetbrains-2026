// With sealed and no else, a missing branch for the new subtype does not compile.
sealed interface Shape
class Circle : Shape
class Square : Shape
class Triangle : Shape

fun name(s: Shape): String = when (s) {
    is Circle -> "circle"
    is Square -> "square"
}

fun main() {
    println(name(Triangle()))
}
