// Trap "!!": only asserts non-null; the type stays Animal, which has no meow().
open class Animal
class Cat : Animal() { fun meow() = println("meow") }
class Dog : Animal()

fun speak(a: Animal) {
    a!!.meow()
}

fun main() {
    speak(Cat())
    speak(Dog())
}
