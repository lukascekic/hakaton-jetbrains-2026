// Right chip "data": equals() now compares the constructor properties.
data class P(val x: Int)

fun main() {
    val a = P(1)
    val b = P(1)
    println(a == b)
}
