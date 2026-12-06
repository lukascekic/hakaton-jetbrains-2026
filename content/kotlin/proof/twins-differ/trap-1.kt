// Trap "==": calls equals(), which a plain class inherits as identity.
class P(val x: Int)

fun main() {
    val a = P(1)
    val b = P(1)
    println(a == b)
}
