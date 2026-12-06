// Enemy "twins differ": two points with the same value are not equal.
class P(val x: Int)

fun main() {
    val a = P(1)
    val b = P(1)
    println(a == b)
}
